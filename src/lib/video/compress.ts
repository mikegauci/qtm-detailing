"use client";

import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality, UrlSource, canEncodeVideo,
} from "mediabunny";
import { MAX_FILE_BYTES } from "./project";

/** Leave headroom under the 50 MB storage limit for container overhead. */
const TARGET_BYTES = 44_000_000;
// Reels export at 720 × 1280, so 1280 leaves room for punch-in zooms without wasting phone time.
const MAX_LONG_SIDE = 1280;
/** Uploads up to 1080p that are already small H.264 MP4s skip compression entirely. */
const PASS_THROUGH_LONG_SIDE = 1920;
const MAX_BITRATE = 6_000_000;
const MIN_BITRATE = 1_000_000;

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

export type CompressResult = { file: File; compressed: boolean };

/**
 * Re-encode a phone video to H.264 MP4 in the browser when it is too big, too high-resolution or in a codec
 * (like iPhone HEVC) that some browsers and the server can't handle. The reel is exported silent, so audio is dropped.
 * Small H.264 files pass through untouched.
 */
export async function prepareVideo(file: File, onProgress: (fraction: number) => void): Promise<CompressResult> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("the file has no video track. Fix: check it plays on your phone, then add it again.");
    const isMp4 = /\.(mp4|mov|m4v)$/i.test(file.name) || file.type === "video/mp4" || file.type === "video/quicktime";
    const longSide = Math.max(track.displayWidth, track.displayHeight);
    const needsWork = file.size > TARGET_BYTES || track.codec !== "avc" || longSide > PASS_THROUGH_LONG_SIDE || !isMp4;
    if (!needsWork) return { file, compressed: false };
    return { file: await compress(input, file.name, onProgress), compressed: true };
  } finally {
    input.dispose();
  }
}

/**
 * Stream a large Drive video straight into the browser and compress it, without ever holding the original in memory
 * (Drive serves byte ranges, so only the part being encoded is downloaded at a time).
 */
export async function compressDriveVideo(drive: { id: string; token: string; name: string }, onProgress: (fraction: number) => void) {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(drive.id)}?alt=media`;
  const source = new UrlSource(url, {
    requestInit: { headers: { Authorization: `Bearer ${drive.token}` } },
    // Give up quickly on auth or CORS failures instead of retrying forever.
    getRetryDelay: (attempts) => attempts < 3 ? 2 ** attempts : null,
  });
  const input = new Input({ source, formats: ALL_FORMATS });
  try {
    return await compress(input, drive.name, onProgress);
  } catch (error) {
    const text = error instanceof Error ? error.message : "";
    if (/401|403/.test(text)) throw new Error("Google Drive refused the download (the access key expired). Fix: tap the video again.");
    if (/Failed to fetch|NetworkError|Load failed/i.test(text)) throw new Error("the download from Google Drive was interrupted. Fix: check your signal or Wi-Fi and tap the video again.");
    throw error;
  } finally {
    input.dispose();
  }
}

async function compress(input: Input, name: string, onProgress: (fraction: number) => void) {
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error("the file has no video track. Fix: check it plays on your phone, then add it again.");
  const width = track.displayWidth;
  const height = track.displayHeight;
  const longSide = Math.max(width, height);

  const duration = await input.computeDuration();
  if (!duration || !Number.isFinite(duration)) throw new Error("its length couldn't be read, so the file may be damaged. Fix: re-export it from your phone.");
  const bitrate = Math.min(MAX_BITRATE, Math.floor(TARGET_BYTES * 8 / duration));
  if (bitrate < MIN_BITRATE) {
    throw new Error(`it's ${Math.round(duration / 60)} minutes long, too long to fit 50 MB. Fix: trim it to under 5 minutes on your phone first.`);
  }
  // A second, smaller pass in case the encoder overshoots (very detailed or noisy footage).
  const attempts = [{ long: MAX_LONG_SIDE, bitrate }, { long: 960, bitrate: Math.max(MIN_BITRATE, bitrate / 2) }];
  for (const [index, attempt] of attempts.entries()) {
    const scale = Math.min(1, attempt.long / longSide);
    const size = { width: even(width * scale), height: even(height * scale) };
    const quality = new Quality({ bitrate: attempt.bitrate, bitrateMode: "constant" });
    if (!(await canEncodeVideo("avc", { ...size, quality }))) {
      throw new Error("this browser can't compress video (needs iOS 17+ or a recent Chrome). Fix: update the browser, or export the video at 1080p from your phone.");
    }
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
    const conversion = await Conversion.init({
      input,
      output,
      video: { codec: "avc", ...size, fit: "contain", quality },
      audio: { discard: true },
      showWarnings: false,
    });
    if (!conversion.isValid) throw new Error("this browser can't decode the video's format. Fix: re-export it as MP4 from your phone.");
    conversion.onProgress = (progress) => onProgress((index + progress) / (index + 1));
    await conversion.execute();
    const buffer = output.target.buffer;
    if (!buffer?.byteLength) throw new Error("compressing it produced an empty file. Fix: try again, or export it at 1080p from your phone.");
    if (buffer.byteLength <= MAX_FILE_BYTES) {
      return new File([buffer], name.replace(/\.[^.]+$/, "") + ".mp4", { type: "video/mp4" });
    }
  }
  throw new Error("it's still over 50 MB after compressing. Fix: trim it on your phone first.");
}
