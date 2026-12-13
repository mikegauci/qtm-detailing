import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { INTRO_SECONDS, LOGO_SECONDS, canEnhance, totalSeconds, heroClip, neonSeconds, neonStart, type Clip, type Project } from "./project";

import { execFfmpeg, videoEncoder, videoSourceFormat } from "./ffmpeg";
const width = 720;
const height = 1280;
const fps = 30;
/** Ramp: first 40% of the output at 2x, the rest at 0.6x (matches SPEED_RATE.ramp = 1.16). */
const RAMP_SPLIT = 0.4;

type RenderClip = Pick<Clip, "kind" | "start" | "length" | "motion" | "brightness" | "transition" | "speed" | "punch"> & {
  grade: boolean;
};

/** A transparent PNG laid over a clip: text, or the glowing logo. y is the top edge as a share of the frame height. */
type Layer = { png: Buffer; y: number; at?: number; glitch?: boolean };
type Extras = { layers?: Layer[]; darken?: boolean };

/** Text and logo images drawn in the browser, keyed caption:<clip id>, intro and cta. */
export type Overlays = Record<string, Buffer>;

/** Quick RGB split with a light hit, used for glitch cuts and the logo reveal. */
const GLITCH = "rgbashift=rh=-14:bh=14:enable='lt(t,0.1)',rgbashift=rh=8:bv=-6:enable='between(t,0.1,0.2)',eq=brightness=0.22:enable='lt(t,0.05)'";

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

async function normalizeClip(binary: string, clip: RenderClip, source: Buffer, folder: string, index: number, extras: Extras = {}) {
  const input = join(folder, `asset-${index}`);
  const dest = join(folder, `clip-${index}.mp4`);
  let sourceArgs: string[];
  if (clip.kind === "image") {
    await sharp(source).rotate().resize(width, height, { fit: "cover" }).png().toFile(input);
    sourceArgs = ["-loop", "1", "-framerate", String(fps), "-i", input];
  } else {
    const format = videoSourceFormat(source);
    await writeFile(input, source);
    const rate = clip.speed === "fast" ? 2 : clip.speed === "slow" ? 0.5 : clip.speed === "ramp" ? 1.16 : 1;
    // A little extra source so rounding never leaves the clip short.
    sourceArgs = ["-ss", String(clip.start), "-t", String(clip.length * rate + 0.2), "-f", format, "-i", input];
  }
  const filters = [
    clip.kind === "video" ? speedFilter(clip, "[0:v]") : "[0:v]null",
    `fps=${fps}`,
    `scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`, "setsar=1",
  ];
  // No zooms: punch-ins and photo pan/zoom were removed because they didn't look good. Old drafts may still set them.
  if (clip.grade) filters.push(`eq=contrast=1.06:saturation=1.12:brightness=${(0.01 + clip.brightness / 100).toFixed(3)}`, "unsharp=3:3:0.3");
  else if (clip.brightness) filters.push(`eq=brightness=${clip.brightness / 100}`);
  if (clip.transition === "fade") filters.push(`fade=t=in:d=${Math.min(0.25, clip.length / 2)}`);
  if (clip.transition === "flash") filters.push(`fade=t=in:color=white:d=${Math.min(0.18, clip.length / 2)}`);
  if (clip.transition === "whip") filters.push(`gblur=sigma=30:sigmaV=0.01:enable='lt(t,${Math.min(0.15, clip.length / 2)})'`);
  if (clip.transition === "glitch") filters.push(GLITCH);
  if (extras.darken) filters.push("eq=brightness=-0.2:saturation=0.8", "vignette=PI/3.5");
  // Layers go on top: each fades in with a small rise, and the logo gets an RGB-split reveal.
  const layers = extras.layers ?? [];
  const layerArgs: string[] = [];
  let graph = `${filters.join(",")}[base0]`;
  for (const [number, layer] of layers.entries()) {
    const file = join(folder, `layer-${index}-${number}.png`);
    await writeFile(file, layer.png);
    layerArgs.push("-loop", "1", "-i", file);
    const at = layer.at ?? 0;
    const glitch = layer.glitch ? `,rgbashift=rh=-18:bh=18:enable='between(t,${at},${at + 0.15})+between(t,${at + 0.3},${at + 0.36})'` : "";
    graph += `;[${number + 1}:v]format=rgba${glitch},fade=t=in:st=${at}:d=0.15:alpha=1[layer${number}]` +
      `;[base${number}][layer${number}]overlay=x=(W-w)/2:y='H*${layer.y.toFixed(3)}-24*max(0,1-(t-${at})/0.25)'[base${number + 1}]`;
  }
  graph += `;[base${layers.length}]null[v]`;
  await execFfmpeg(binary, [
    "-hide_banner", "-loglevel", "error", "-filter_threads", "1",
    ...sourceArgs, ...layerArgs, "-filter_complex", graph, "-map", "[v]", "-an", "-t", String(clip.length),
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

/** The QTM logo with a purple glow, as a transparent PNG. */
async function glowingLogo(maxWidth: number) {
  const logo = await sharp(join(process.cwd(), "public", "qtm-logo.png"))
    .resize({ width: maxWidth, height: Math.round(maxWidth * 0.6), fit: "inside" }).png().toBuffer();
  const { width: w = maxWidth, height: h = 200 } = await sharp(logo).metadata();
  const glow = await sharp(logo).tint("#8b5cf6").blur(14).png().toBuffer();
  const pad = 40;
  return sharp({ create: { width: w + pad * 2, height: h + pad * 2, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: glow, left: pad, top: pad }, { input: glow, left: pad, top: pad, blend: "screen" }, { input: logo, left: pad, top: pad }])
    .png().toBuffer();
}

/** A dark title shot: the hero after shot dimmed behind the layers, or a plain dark frame when there is none. */
async function titleShot(binary: string, project: Project, folder: string, index: number, seconds: number, layers: Layer[],
  load: (asset: string) => Promise<Buffer>) {
  const hero = heroClip(project);
  const still: RenderClip = {
    kind: "image", start: 0, length: seconds, motion: false, brightness: 0, transition: "cut", speed: "normal", punch: false, grade: false,
  };
  if (!hero) {
    const dark = await sharp({ create: { width, height, channels: 3, background: "#08090b" } }).png().toBuffer();
    return normalizeClip(binary, still, dark, folder, index, { layers });
  }
  const source = await load(hero.asset);
  const background: RenderClip = hero.kind === "video"
    ? { ...still, kind: "video", start: hero.start }
    : { ...still, motion: true };
  return normalizeClip(binary, background, source, folder, index, { layers, darken: true });
}

/**
 * The part of a shot sent to fal.ai for neon streaks: at the shot's speed and framing, and at
 * least 3 seconds long because the model rejects anything shorter.
 */
export async function renderNeonSource(clip: Clip, source: Buffer) {
  const folder = await mkdtemp(join(tmpdir(), "qtm-neon-"));
  try {
    const binary = await videoEncoder();
    const file = await normalizeClip(binary, {
      ...clip, start: neonStart(clip), length: neonSeconds(clip), transition: "cut", brightness: 0, grade: false, motion: clip.kind === "image" || clip.motion,
    }, source, folder, 0);
    return await readFile(file);
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
}

export async function renderVideo(project: Project, load: (asset: string) => Promise<Buffer>, overlays: Overlays = {}) {
  const folder = await mkdtemp(join(tmpdir(), "qtm-reel-"));
  const effects = project.effects;
  try {
    const binary = await videoEncoder();
    const clips: string[] = [];
    if (effects.intro) try {
      const layers: Layer[] = [{ png: await glowingLogo(520), y: 0.2, glitch: true }];
      if (overlays.intro) layers.push({ png: overlays.intro, y: 0.43, at: 0.5 });
      clips.push(await titleShot(binary, project, folder, clips.length, INTRO_SECONDS, layers, load));
    } catch (error) {
      console.error("QTM intro failed", error);
      throw new Error("The logo intro couldn't be made. Fix: turn off Logo intro under Reel style and export again.");
    }
    for (const [index, clip] of project.clips.entries()) {
      let source: Buffer;
      try {
        source = await load(clip.asset);
      } catch (error) {
        throw new Error(`${clip.kind === "image" ? "Photo" : "Clip"} ${index + 1} “${clip.name}” couldn't be downloaded from storage${error instanceof Error ? ` (${error.message.split(". Fix:")[0]})` : ""}. Fix: remove it and add it again.`);
      }
      const enhance = canEnhance(project, clip);
      let transition = clip.transition;
      if ((transition === "flash" && !effects.flash) || (transition === "whip" && !effects.whip) || (transition === "glitch" && !effects.glitch)) transition = "cut";
      const speed = (clip.speed === "slow" && !effects.slowMo) || ((clip.speed === "fast" || clip.speed === "ramp") && !effects.speedRamp)
        ? "normal" : clip.speed;
      const caption = effects.captions && clip.caption ? overlays[`caption:${clip.id}`] : undefined;
      try {
        clips.push(await normalizeClip(binary, {
          ...clip, transition, speed: clip.kind === "image" ? "normal" : speed,
          punch: clip.punch && effects.punchIn,
          brightness: enhance ? clip.brightness : 0,
          grade: enhance && effects.grade,
        }, source, folder, clips.length, caption ? { layers: [{ png: caption, y: 0.66 }] } : {}));
      } catch (error) {
        console.error("QTM clip render failed", index, error);
        throw new Error(clipProblem(error, clip, index));
      }
    }
    if (project.logo && effects.outro) try {
      const layers: Layer[] = [{ png: await glowingLogo(520), y: 0.26 }];
      if (overlays.cta) layers.push({ png: overlays.cta, y: 0.5, at: 0.35 });
      clips.push(await titleShot(binary, project, folder, clips.length, LOGO_SECONDS, layers, load));
    } catch (error) {
      console.error("QTM ending failed", error);
      throw new Error("The book-now ending couldn't be made. Fix: turn off Book now ending under Reel style and export again.");
    } else if (project.logo) try {
      const logo = await sharp(join(process.cwd(), "public", "qtm-logo.png"))
        .resize({ width: 420, height: 330, fit: "inside" }).png().toBuffer();
      const outCard = await sharp({ create: { width, height, channels: 3, background: "#08090b" } })
        .composite([{ input: logo, gravity: "centre" }]).png().toBuffer();
      clips.push(await normalizeClip(binary, {
        kind: "image", start: 0, length: LOGO_SECONDS, motion: false, brightness: 0,
        transition: "cut", speed: "normal", punch: false, grade: false,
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
    // A small still for the Versions list: a frame just after the logo intro, so it shows the car.
    const thumbnail = await stillFrame(binary, output, folder, Math.min((effects.intro ? INTRO_SECONDS : 0) + 1, Math.max(0, totalSeconds(project) - 0.5)));
    return { video: await readFile(output), thumbnail };
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
}

async function stillFrame(binary: string, video: string, folder: string, at: number) {
  try {
    const still = join(folder, "thumb.jpg");
    await execFfmpeg(binary, [
      "-hide_banner", "-loglevel", "error", "-ss", at.toFixed(2), "-i", video,
      "-frames:v", "1", "-vf", "scale=180:-2", "-q:v", "6", "-y", still,
    ], { timeout: 10_000 });
    return `data:image/jpeg;base64,${(await readFile(still)).toString("base64")}`;
  } catch (error) {
    console.error("QTM thumbnail failed", error);
    return null;
  }
}

/** A thumbnail for a version exported before thumbnails were kept. */
export async function videoThumbnail(source: Buffer, at: number) {
  const folder = await mkdtemp(join(tmpdir(), "qtm-thumb-"));
  try {
    const video = join(folder, "reel.mp4");
    await writeFile(video, source);
    return await stillFrame(await videoEncoder(), video, folder, at);
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
}
