import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

export const execFfmpeg = promisify(execFile);

export async function videoEncoder() {
  if (process.env.VIDEO_FFMPEG_PATH) return process.env.VIDEO_FFMPEG_PATH;
  if (!process.env.VERCEL) return "ffmpeg";
  return (await import("@ffmpeg-installer/ffmpeg")).default.path;
}

export function videoSourceFormat(buffer: Buffer) {
  if (buffer.length < 12) throw new Error("A video file is empty or only partly uploaded. Fix: remove it and add it again.");
  if (buffer.subarray(4, 8).toString() === "ftyp") return "mov";
  if (buffer.readUInt32BE(0) === 0x1a45dfa3) return "matroska";
  throw new Error("A video isn't MP4, MOV or WebM. Fix: re-export it from your phone as MP4 and add it again.");
}

export async function makeVideoThumbnail(source: Buffer) {
  const format = videoSourceFormat(source);
  const binary = await videoEncoder();
  const folder = await mkdtemp(join(tmpdir(), "qtm-thumb-"));
  try {
    const input = join(folder, "clip");
    await writeFile(input, source);
    const { stdout } = await execFfmpeg(binary, [
      "-hide_banner", "-loglevel", "error", "-f", format, "-i", input, "-map", "0:v:0",
      "-frames:v", "1", "-vf", "scale=320:320:force_original_aspect_ratio=decrease",
      "-threads", "1", "-an", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1",
    ], { encoding: "buffer", timeout: 8000, maxBuffer: 1024 * 1024 });
    return stdout;
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
}
