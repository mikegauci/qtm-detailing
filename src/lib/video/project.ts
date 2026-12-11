import { z } from "zod";

export const BUCKET = "video-editor";
export const MAX_FILE_BYTES = 50_000_000;
export const MAX_CLIPS = 24;
export const LOGO_SECONDS = 2;
export const MAX_REEL_SECONDS = 60;
export const MIN_CLIP_SECONDS = 0.25;
/** House tempo the AI cuts to. */
export const REEL_BPM = 124;
export const BEAT_SECONDS = 60 / REEL_BPM;
/** Hard AI spend limit for one reel, in USD. */
export const REEL_BUDGET_USD = 3;
/** fal.ai Kling 2.5 Turbo Pro, 5 second image-to-video. */
export const ANIMATION_COST_USD = 0.35;

export const EFFECTS = ["punchIn", "speedRamp", "slowMo", "flash", "whip", "grade", "animate"] as const;
export type Effect = (typeof EFFECTS)[number];
export const EFFECT_LABELS: Record<Effect, string> = {
  punchIn: "Zoom punch-ins",
  speedRamp: "Speed ramps",
  slowMo: "Slow-mo",
  flash: "Flash transitions",
  whip: "Whip transitions",
  grade: "Colour grade",
  animate: "AI photo motion",
};
/** Effects that change how the car looks. They only ever apply to after shots, and only when enhancement is on. */
export const ENHANCING_EFFECTS: Effect[] = ["grade", "animate"];

export const effectsSchema = z.object(Object.fromEntries(EFFECTS.map((effect) => [effect, z.boolean().default(true)])) as
  Record<Effect, z.ZodDefault<z.ZodBoolean>>);
export type Effects = z.infer<typeof effectsSchema>;
export const allEffects = Object.fromEntries(EFFECTS.map((effect) => [effect, true])) as Effects;

export const roles = ["before", "process", "after"] as const;
export const speeds = ["normal", "fast", "slow", "ramp"] as const;
export const transitions = ["cut", "fade", "flash", "whip"] as const;

/** Source seconds consumed per output second. */
export const SPEED_RATE: Record<(typeof speeds)[number], number> = { normal: 1, fast: 2, slow: 0.5, ramp: 1.16 };

export const assetId = z.uuid();
/** A region to blur, normalized to the source frame. t is the source time it was seen at; null covers the whole clip. */
export const blurBoxSchema = z.object({
  t: z.number().min(0).max(3600).nullable(),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0.005).max(1),
  h: z.number().min(0.005).max(1),
});
export type BlurBox = z.infer<typeof blurBoxSchema>;
export const MAX_BLUR_BOXES = 60;
export const clipSchema = z.object({
  id: z.uuid(),
  asset: assetId,
  kind: z.enum(["image", "video"]),
  name: z.string().max(200),
  start: z.number().min(0).max(3600),
  length: z.number().min(MIN_CLIP_SECONDS).max(60),
  sourceLength: z.number().min(MIN_CLIP_SECONDS).max(3600),
  brightness: z.number().min(-20).max(20),
  volume: z.number().min(0).max(150),
  transition: z.enum(transitions),
  motion: z.boolean(),
  generated: z.boolean(),
  role: z.enum(roles).nullable().default(null),
  speed: z.enum(speeds).default("normal"),
  punch: z.boolean().default(false),
  blur: z.array(blurBoxSchema).max(MAX_BLUR_BOXES).default([]),
}).refine((clip) => clip.kind === "image" || clip.start + sourceSeconds(clip) <= clip.sourceLength + 0.01);

export const projectSchema = z.object({
  clips: z.array(clipSchema).max(MAX_CLIPS),
  logo: z.boolean(),
  enhanceAfter: z.boolean().default(false),
  effects: effectsSchema.default(allEffects),
  /** Timeline signature at the last number-plate review, so the owner is asked again after edits. */
  plateCheck: z.string().max(20_000).nullable().default(null),
}).refine((project) => new Set(project.clips.map((clip) => clip.id)).size === project.clips.length);

export type Clip = z.infer<typeof clipSchema>;
export type Project = z.infer<typeof projectSchema>;
export type Role = (typeof roles)[number];
export type Suggestion = { style: string; search: string; bpm: number; section: string; sync: string; time: number; examples?: string[] };
export type Removed = { name: string; reason: string };
export type CostSummary = { reel: number; month: number };

export const emptyProject: Project = { clips: [], logo: true, enhanceAfter: false, effects: allEffects, plateCheck: null };

/** Changes when shots are added, removed, retimed or re-sped, which is when plates need checking again. */
type ReviewedRange = { a: string; f: number; t: number };

/** The part of each source file the timeline uses: photos are a single point, videos a time range. */
function usedRanges(project: Project): ReviewedRange[] {
  return project.clips.map((clip) => clip.kind === "image"
    ? { a: clip.asset, f: 0, t: 0 }
    : { a: clip.asset, f: clip.start, t: clip.start + sourceSeconds(clip) });
}

/**
 * The footage checked for plates around a video's used part: a little before it and up to double after it, so AI edits
 * that speed a shot up or nudge it later stay inside footage the owner has already reviewed.
 */
export function plateWindow(clip: Pick<Clip, "kind" | "start" | "length" | "speed" | "sourceLength">) {
  if (clip.kind === "image") return { from: 0, to: 0 };
  const used = sourceSeconds(clip);
  return { from: Math.max(0, clip.start - 0.5), to: Math.min(clip.sourceLength, clip.start + used * 2 + 0.5) };
}

function reviewedRanges(project: Project): ReviewedRange[] {
  try {
    const parsed: unknown = JSON.parse(project.plateCheck ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is ReviewedRange =>
      typeof item?.a === "string" && typeof item.f === "number" && typeof item.t === "number") : [];
  } catch {
    return []; // Drafts from before ranges were stored need one more check.
  }
}

/**
 * Whether every shot on the timeline uses only footage the owner has already checked for number plates. AI edits that
 * just shorten, speed up or reorder shots stay inside checked footage, so they don't need another review.
 */
export function platesReviewed(project: Project) {
  const reviewed = reviewedRanges(project);
  return usedRanges(project).every((used) => reviewed.some((range) =>
    range.a === used.a && range.f <= used.f + 0.05 && range.t >= used.t - 0.05));
}

/** Record the footage just checked, keeping what was checked before. */
export function markPlatesReviewed(project: Project) {
  const checked = project.clips.map((clip) => ({ a: clip.asset, f: plateWindow(clip).from, t: plateWindow(clip).to }));
  const ranges = [...reviewedRanges(project), ...checked]
    .map((range) => ({ a: range.a, f: Math.round(range.f * 100) / 100, t: Math.round(range.t * 100) / 100 }));
  const unique = ranges.filter((range, index) => ranges.findIndex((other) =>
    other.a === range.a && other.f <= range.f && other.t >= range.t) === index);
  return JSON.stringify(unique.slice(-150));
}

/** Whether a clip may be graded, brightened or AI-animated. Before shots always stay original. */
export function canEnhance(project: Pick<Project, "enhanceAfter">, clip: Pick<Clip, "role">) {
  return project.enhanceAfter && clip.role === "after";
}

export type Speed = (typeof speeds)[number];

export function sourceSeconds(clip: { kind: "image" | "video"; length: number; speed: Speed }) {
  return clip.kind === "image" ? clip.length : clip.length * SPEED_RATE[clip.speed];
}

export function totalSeconds(project: Project) {
  return project.clips.reduce((total, clip) => total + clip.length, 0) +
    (project.clips.length && project.logo ? LOGO_SECONDS : 0);
}

export function exceedsReelLimit(project: Project) {
  return totalSeconds(project) > MAX_REEL_SECONDS + 1e-9;
}

export function clipDefaults(asset: string, name: string, kind: Clip["kind"], sourceLength = 2): Clip {
  return {
    id: crypto.randomUUID(), asset, kind, name: name.slice(0, 200), start: 0,
    length: Math.min(sourceLength, kind === "image" ? 2 : 8),
    sourceLength, brightness: 0, volume: 100, transition: "cut", motion: false, generated: false,
    role: null, speed: "normal", punch: false, blur: [],
  };
}

export function clipDurationLimit(clip: Pick<Clip, "kind" | "sourceLength" | "start" | "speed">) {
  if (clip.kind === "image") return 60;
  return Math.max(MIN_CLIP_SECONDS, Math.min(60, (clip.sourceLength - clip.start) / SPEED_RATE[clip.speed]));
}

export function setClipStart(clip: Clip, start: number): Clip {
  if (clip.kind === "image") return clip;
  const limited = { ...clip, start: Math.max(0, Math.min(start, clip.sourceLength - MIN_CLIP_SECONDS * SPEED_RATE[clip.speed])) };
  return setClipDuration(limited, clip.length);
}

export function setClipDuration(clip: Clip, length: number): Clip {
  return { ...clip, length: Math.max(MIN_CLIP_SECONDS, Math.min(length, clipDurationLimit(clip))) };
}

export function setClipSpeed(clip: Clip, speed: Clip["speed"]): Clip {
  if (clip.kind === "image") return clip;
  const changed = { ...clip, speed };
  const start = Math.max(0, Math.min(changed.start, clip.sourceLength - MIN_CLIP_SECONDS * SPEED_RATE[speed]));
  return setClipDuration({ ...changed, start }, clip.length);
}

export function formatTime(seconds: number) {
  const ticks = Math.round(seconds * 10);
  return `${Math.floor(ticks / 600)}:${(Math.floor(ticks / 10) % 60).toString().padStart(2, "0")}.${ticks % 10}`;
}

export function formatUsd(amount: number) {
  return `$${amount.toFixed(amount > 0 && amount < 0.1 ? 3 : 2)}`;
}
