import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { LOGO_SECONDS, canEnhance, type BlurBox, type Clip, type Project } from "./project";

import { execFfmpeg, videoEncoder, videoSourceFormat } from "./ffmpeg";
const width = 720;
const height = 1280;
const fps = 30;
/** Ramp: first 40% of the output at 2x, the rest at 0.6x (matches SPEED_RATE.ramp = 1.16). */
const RAMP_SPLIT = 0.4;

type RenderClip = Pick<Clip, "kind" | "start" | "length" | "motion" | "brightness" | "transition" | "speed" | "punch" | "shake" | "blur"> & {
  grade: boolean;
};

const clamp01 = (value: number) => Math.min(Math.max(value, 0), 1);

/** Grow a detected plate box so a moving plate stays covered between samples. */
function padBox(box: BlurBox, padX = 0.25, padY = 0.35) {
  const x = clamp01(box.x - box.w * padX);
  const y = clamp01(box.y - box.h * padY);
  return { x, y, w: Math.min(1 - x, box.w * (1 + padX * 2)), h: Math.min(1 - y, box.h * (1 + padY * 2)) };
}

/** Blur plate regions on the source frames, before any speed change, timed to when each box was seen. */
function blurGraph(boxes: BlurBox[], start: number) {
  if (!boxes.length) return { graph: "", label: "[0:v]" };
  const times = [...new Set(boxes.flatMap((box) => box.t === null ? [] : [box.t]))].sort((a, b) => a - b);
  const window = (t: number | null) => {
    if (t === null) return null;
    const index = times.indexOf(t);
    const from = index === 0 ? 0 : Math.max(0, (times[index - 1] + t) / 2 - start - 0.08);
    const to = index === times.length - 1 ? 3600 : (t + times[index + 1]) / 2 - start + 0.08;
    return [from, to];
  };
  const parts = [`[0:v]split=${boxes.length + 1}[blur0]${boxes.map((_, index) => `[bs${index}]`).join("")}`];
  boxes.forEach((box, index) => {
    const { x, y, w, h } = padBox(box);
    const span = window(box.t);
    const enable = span ? `:enable='between(t,${span[0].toFixed(3)},${span[1].toFixed(3)})'` : "";
    parts.push(`[bs${index}]crop=w='2*trunc(iw*${w.toFixed(4)}/2)':h='2*trunc(ih*${h.toFixed(4)}/2)':x='2*trunc(iw*${x.toFixed(4)}/2)':y='2*trunc(ih*${y.toFixed(4)}/2)',` +
      `boxblur=luma_radius='min(w,h)/3':luma_power=3:chroma_radius='min(cw,ch)/3':chroma_power=3[bb${index}]`);
    parts.push(`[blur${index}][bb${index}]overlay=x='2*trunc(main_w*${x.toFixed(4)}/2)':y='2*trunc(main_h*${y.toFixed(4)}/2)'${enable}[blur${index + 1}]`);
  });
  return { graph: parts.join(";") + ";", label: `[blur${boxes.length}]` };
}

async function blurImage(source: Buffer, boxes: BlurBox[]) {
  const { data, info } = await sharp(source).rotate().toBuffer({ resolveWithObject: true });
  if (!boxes.length) return data;
  const composites = await Promise.all(boxes.map(async (box) => {
    const { x, y, w, h } = padBox(box, 0.12, 0.2);
    const left = Math.min(info.width - 1, Math.round(x * info.width));
    const top = Math.min(info.height - 1, Math.round(y * info.height));
    const width = Math.max(1, Math.min(info.width - left, Math.round(w * info.width)));
    const height = Math.max(1, Math.min(info.height - top, Math.round(h * info.height)));
    const region = await sharp(data).extract({ left, top, width, height })
      .blur(Math.max(4, Math.min(width, height) / 4)).toBuffer();
    return { input: region, left, top };
  }));
  return sharp(data).composite(composites).toBuffer();
}

function speedFilter(clip: RenderClip, input: string) {
  const L = clip.length;
  switch (clip.speed) {
    case "fast": return `${input}setpts=(PTS-STARTPTS)/2`;
    case "slow": return `${input}setpts=(PTS-STARTPTS)*2`;
    case "ramp": {
      const fastSource = L * RAMP_SPLIT * 2;
      return `${input}split=2[a][b];[a]trim=0:${fastSource},setpts=(PTS-STARTPTS)/2[a2];` +
        `[b]trim=${fastSource},setpts=(PTS-STARTPTS)/0.6[b2];[a2][b2]concat=n=2:v=1:a=0`;
    }
    default: return `${input}setpts=PTS-STARTPTS`;
  }
}

async function normalizeClip(binary: string, clip: RenderClip, source: Buffer, folder: string, index: number) {
  const input = join(folder, `asset-${index}`);
  const dest = join(folder, `clip-${index}.mp4`);
  const frames = Math.ceil(clip.length * fps);
  let sourceArgs: string[];
  if (clip.kind === "image") {
    await sharp(await blurImage(source, clip.blur)).resize(width, height, { fit: "cover" }).png().toFile(input);
    sourceArgs = clip.motion && !clip.punch ? ["-i", input] : ["-loop", "1", "-framerate", String(fps), "-i", input];
  } else {
    const format = videoSourceFormat(source);
    await writeFile(input, source);
    const rate = clip.speed === "fast" ? 2 : clip.speed === "slow" ? 0.5 : clip.speed === "ramp" ? 1.16 : 1;
    // A little extra source so rounding never leaves the clip short.
    sourceArgs = ["-ss", String(clip.start), "-t", String(clip.length * rate + 0.2), "-f", format, "-i", input];
  }
  const blur = clip.kind === "video" ? blurGraph(clip.blur, clip.start) : { graph: "", label: "[0:v]" };
  const filters = [
    clip.kind === "video" ? blur.graph + speedFilter(clip, blur.label) : "[0:v]null",
    `fps=${fps}`,
    `scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`, "setsar=1",
  ];
  if (clip.punch) {
    // Quick push-in over the first ~6 frames, then hold the tighter framing.
    filters.push(`zoompan=z='min(1.15,1+0.025*in)':d=1:x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':s=${width}x${height}:fps=${fps}`);
  } else if (clip.kind === "image" && clip.motion) {
    filters.push(`zoompan=z='min(1.08,1+on*${0.08 / frames})':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${frames}:s=${width}x${height}:fps=${fps}`);
  }
  if (clip.shake) {
    filters.push(`scale=${width + 40}:${height + 72}`,
      `crop=${width}:${height}:x='20+if(lt(t,0.4),16*sin(t*70),0)':y='36+if(lt(t,0.4),16*sin(t*53),0)'`, "setsar=1");
  }
  if (clip.grade) filters.push(`eq=contrast=1.06:saturation=1.12:brightness=${(0.01 + clip.brightness / 100).toFixed(3)}`, "unsharp=3:3:0.3");
  else if (clip.brightness) filters.push(`eq=brightness=${clip.brightness / 100}`);
  if (clip.transition === "fade") filters.push(`fade=t=in:d=${Math.min(0.25, clip.length / 2)}`);
  if (clip.transition === "flash") filters.push(`fade=t=in:color=white:d=${Math.min(0.18, clip.length / 2)}`);
  if (clip.transition === "whip") filters.push(`gblur=sigma=30:sigmaV=0.01:enable='lt(t,${Math.min(0.15, clip.length / 2)})'`);
  await execFfmpeg(binary, [
    "-hide_banner", "-loglevel", "error", "-filter_threads", "1",
    ...sourceArgs, "-filter_complex", `${filters.join(",")}[v]`, "-map", "[v]", "-an", "-t", String(clip.length),
    "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-r", String(fps),
    "-y", dest,
  ], { timeout: 90_000 });
  return dest;
}

/** Turn an ffmpeg or sharp failure into a message that names the clip and says what to do. */
function clipProblem(error: unknown, clip: Pick<Clip, "kind" | "name">, index: number) {
  const label = `${clip.kind === "image" ? "Photo" : "Clip"} ${index + 1} “${clip.name}”`;
  const failure = error as { killed?: boolean; signal?: string; stderr?: string | Buffer; message?: string };
  const stderr = String(failure.stderr ?? "");
  const detail = (stderr.trim().split("\n").at(-1) || failure.message || "").replace(/\/tmp\/\S+/g, "").slice(0, 160);
  if (failure.killed || failure.signal === "SIGTERM") {
    return `${label} took too long to process. Fix: shorten its duration or remove it, then render again.`;
  }
  if (/Invalid data|moov atom not found|could not find codec|Unsupported codec|does not contain any stream/i.test(stderr)) {
    return `${label} is damaged or in a format the server can't read. Fix: re-export it from your phone as MP4 (H.264), or remove it.`;
  }
  if (clip.kind === "image" && /unsupported image format|heif|Input buffer/i.test(detail)) {
    return `${label} is in a photo format the server can't read (often HEIC). Fix: save it as JPEG on your phone and add it again.`;
  }
  if (error instanceof Error && /Fix:/.test(error.message)) return `${label}: ${error.message}`;
  return `${label} couldn't be processed (${detail || "unknown error"}). Fix: remove it from the timeline or add it again.`;
}

export async function renderVideo(project: Project, load: (asset: string) => Promise<Buffer>) {
  const folder = await mkdtemp(join(tmpdir(), "qtm-reel-"));
  const effects = project.effects;
  try {
    const binary = await videoEncoder();
    const clips: string[] = [];
    for (const [index, clip] of project.clips.entries()) {
      let source: Buffer;
      try {
        source = await load(clip.asset);
      } catch (error) {
        throw new Error(`${clip.kind === "image" ? "Photo" : "Clip"} ${index + 1} “${clip.name}” couldn't be downloaded from storage${error instanceof Error ? ` (${error.message.split(". Fix:")[0]})` : ""}. Fix: remove it and add it again.`);
      }
      const enhance = canEnhance(project, clip);
      let transition = clip.transition;
      if ((transition === "flash" && !effects.flash) || (transition === "whip" && !effects.whip)) transition = "cut";
      const speed = (clip.speed === "slow" && !effects.slowMo) || ((clip.speed === "fast" || clip.speed === "ramp") && !effects.speedRamp)
        ? "normal" : clip.speed;
      try {
        clips.push(await normalizeClip(binary, {
          ...clip, transition, speed: clip.kind === "image" ? "normal" : speed,
          punch: clip.punch && effects.punchIn,
          shake: clip.shake && effects.shake,
          brightness: enhance ? clip.brightness : 0,
          grade: enhance && effects.grade,
        }, source, folder, index));
      } catch (error) {
        console.error("QTM clip render failed", index, error);
        throw new Error(clipProblem(error, clip, index));
      }
    }
    if (project.logo) try {
      const logo = await sharp(join(process.cwd(), "public", "qtm-logo.png"))
        .resize({ width: 420, height: 330, fit: "inside" }).png().toBuffer();
      const outCard = await sharp({ create: { width, height, channels: 3, background: "#08090b" } })
        .composite([{ input: logo, gravity: "centre" }]).png().toBuffer();
      clips.push(await normalizeClip(binary, {
        kind: "image", start: 0, length: LOGO_SECONDS, motion: false, brightness: 0,
        transition: "cut", speed: "normal", punch: false, shake: false, grade: false, blur: [],
      }, outCard, folder, clips.length));
    } catch (error) {
      console.error("QTM end card failed", error);
      throw new Error("The QTM end card couldn't be made. Fix: untick QTM Detailing end card and render again.");
    }
    const manifest = join(folder, "timeline.txt");
    await writeFile(manifest, clips.map((_, index) => `file 'clip-${index}.mp4'`).join("\n"));
    const output = join(folder, "qtm-reel.mp4");
    try {
      await execFfmpeg(binary, [
        "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "1",
        "-i", manifest, "-c", "copy", "-movflags", "+faststart", output,
      ], { timeout: 20_000 });
    } catch (error) {
      console.error("QTM concat failed", error);
      throw new Error("The clips rendered but couldn't be joined into one video. Fix: render again; if it repeats, remove the last clip you added.");
    }
    return await readFile(output);
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
}
