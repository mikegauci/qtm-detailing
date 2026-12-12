import { Anton } from "next/font/google";
import type { Project } from "./project";

/** Bold condensed type for captions, in the style of detailing reels. */
export const captionFont = Anton({ weight: "400", subsets: ["latin"], display: "swap", variable: "--font-caption" });

type Line = { text: string; size: number; tone: "cyan" | "violet" };

const WIDTH = 720;
const MAX_TEXT_WIDTH = 640;
const TONES = {
  cyan: { fill: ["#ffffff", "#bff6ff"], glow: "#22d3ee", edge: "#7c3aed" },
  violet: { fill: ["#ffffff", "#ede4ff"], glow: "#a855f7", edge: "#4c1d95" },
};

/** Draw centred lines of glowing text on a transparent 720 px wide canvas, as a PNG data URL. */
function drawText(lines: Line[]) {
  const pad = 40;
  const gap = 10;
  const height = Math.ceil(lines.reduce((total, line) => total + line.size + gap, pad * 2));
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser couldn't draw the captions. Fix: update the browser, or turn off Captions.");
  context.textAlign = "center";
  context.textBaseline = "top";
  let y = pad;
  for (const line of lines) {
    const tone = TONES[line.tone];
    let size = line.size;
    context.font = `${size}px ${captionFont.style.fontFamily}`;
    // Shrink long captions until they fit inside the frame.
    while (context.measureText(line.text).width > MAX_TEXT_WIDTH && size > 24) {
      size -= 2;
      context.font = `${size}px ${captionFont.style.fontFamily}`;
    }
    const top = y + (line.size - size) / 2;
    const gradient = context.createLinearGradient(0, top, 0, top + size);
    gradient.addColorStop(0, tone.fill[0]);
    gradient.addColorStop(1, tone.fill[1]);
    context.lineJoin = "round";
    // Outer glow, then a dark edge so text stays readable on white paint, then the fill.
    context.shadowColor = tone.glow;
    context.shadowBlur = size * 0.45;
    context.strokeStyle = tone.glow;
    context.lineWidth = Math.max(4, size * 0.08);
    context.strokeText(line.text, WIDTH / 2, top);
    context.shadowBlur = 0;
    context.strokeStyle = tone.edge;
    context.lineWidth = Math.max(2, size * 0.04);
    context.strokeText(line.text, WIDTH / 2, top);
    context.fillStyle = gradient;
    context.fillText(line.text, WIDTH / 2, top);
    y += line.size + gap;
  }
  return canvas.toDataURL("image/png");
}

/** The captions, intro line and call to action for a reel, keyed the way the server expects. */
export async function makeOverlays(project: Project) {
  const { effects } = project;
  const overlays: Record<string, string> = {};
  if (!project.clips.length) return overlays;
  await document.fonts.load(`80px ${captionFont.style.fontFamily}`);
  if (effects.intro && project.introText) overlays.intro = drawText([{ text: project.introText.toUpperCase(), size: 44, tone: "violet" }]);
  if (effects.outro && project.logo && (project.ctaTitle || project.ctaSubtitle)) {
    overlays.cta = drawText([
      ...(project.ctaTitle ? [{ text: project.ctaTitle.toUpperCase(), size: 68, tone: "cyan" as const }] : []),
      ...(project.ctaSubtitle ? [{ text: project.ctaSubtitle.toUpperCase(), size: 44, tone: "violet" as const }] : []),
    ]);
  }
  if (effects.captions) {
    for (const clip of project.clips) {
      if (clip.caption) overlays[`caption:${clip.id}`] = drawText([{ text: clip.caption.toUpperCase(), size: 76, tone: "cyan" }]);
    }
  }
  return overlays;
}
