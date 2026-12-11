"use client";

import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality, canEncodeVideo,
} from "mediabunny";
import { MAX_FILE_BYTES } from "./project";

/** Leave headroom under the 50 MB storage limit for container overhead. */
const TARGET_BYTES = 44_000_000;
const MAX_LONG_SIDE = 1920;
const MAX_BITRATE = 8_000_000;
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
    if (!track) throw new Error("This file has no video.");
    const width = track.displayWidth;
    const height = track.displayHeight;
    const longSide = Math.max(width, height);
    const isMp4 = /\.(mp4|mov|m4v)$/i.test(file.name) || file.type === "video/mp4" || file.type === "video/quicktime";
    const needsWork = file.size > TARGET_BYTES || track.codec !== "avc" || longSide > MAX_LONG_SIDE || !isMp4;
    if (!needsWork) return { file, compressed: false };

    const duration = await input.computeDuration();
    if (!duration || !Number.isFinite(duration)) throw new Error("This video's length couldn't be read.");
    const bitrate = Math.min(MAX_BITRATE, Math.floor(TARGET_BYTES * 8 / duration));
    if (bitrate < MIN_BITRATE) {
      throw new Error(`This video is ${Math.round(duration / 60)} minutes long. Trim it to under 5 minutes on your phone first.`);
    }
    // A second, smaller pass in case the encoder overshoots (very detailed or noisy footage).
    const attempts = [{ long: MAX_LONG_SIDE, bitrate }, { long: 1280, bitrate: Math.max(MIN_BITRATE, bitrate / 2) }];
    for (const [index, attempt] of attempts.entries()) {
      const scale = Math.min(1, attempt.long / longSide);
      const size = { width: even(width * scale), height: even(height * scale) };
      const quality = new Quality({ bitrate: attempt.bitrate, bitrateMode: "constant" });
      if (!(await canEncodeVideo("avc", { ...size, quality }))) {
        throw new Error("This browser can't compress video. Try Safari or Chrome, or export a smaller video from your phone.");
      }
      const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
      const conversion = await Conversion.init({
        input,
        output,
        video: { codec: "avc", ...size, fit: "contain", quality },
        audio: { discard: true },
        showWarnings: false,
      });
      if (!conversion.isValid) throw new Error("This video format can't be converted in this browser.");
      conversion.onProgress = (progress) => onProgress((index + progress) / (index + 1));
      await conversion.execute();
      const buffer = output.target.buffer;
      if (!buffer?.byteLength) throw new Error("Compressing the video produced an empty file.");
      if (buffer.byteLength <= MAX_FILE_BYTES) {
        const name = file.name.replace(/\.[^.]+$/, "") + ".mp4";
        return { file: new File([buffer], name, { type: "video/mp4" }), compressed: true };
      }
    }
    throw new Error("This video is still over 50 MB after compressing. Trim it on your phone first.");
  } finally {
    input.dispose();
  }
}
