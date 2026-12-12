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
/** fal.ai Kling O1 video edit, billed per second of video. It only accepts clips of 3 to 10 seconds. */
export const NEON_USD_PER_SECOND = 0.168;
export const NEON_MIN_SECONDS = 3;
export const NEON_MAX_SECONDS = 5;
/** Glitch logo intro at the start of the reel. */
export const INTRO_SECONDS = 1.6;

export const EFFECTS = ["punchIn", "speedRamp", "slowMo", "flash", "whip", "glitch", "intro", "captions", "outro", "grade", "animate", "neon"] as const;
export type Effect = (typeof EFFECTS)[number];
export const EFFECT_LABELS: Record<Effect, string> = {
  punchIn: "Zoom punch-ins",
  speedRamp: "Speed ramps",
  slowMo: "Slow-mo",
  flash: "Flash transitions",
  whip: "Whip transitions",
  glitch: "Glitch cuts",
  intro: "Logo intro",
  captions: "Captions",
  outro: "Book now ending",
  grade: "Colour grade",
  animate: "AI photo motion",
  neon: "AI neon streaks",
};
/** Effects that change how the car looks. They only ever apply to after shots, and only when enhancement is on. */
export const ENHANCING_EFFECTS: Effect[] = ["grade", "animate", "neon"];
/** Effects that use fal.ai, so they need FAL_KEY. */
export const FAL_EFFECTS: Effect[] = ["animate", "neon"];

export const effectsSchema = z.object(Object.fromEntries(EFFECTS.map((effect) => [effect, z.boolean().default(true)])) as
  Record<Effect, z.ZodDefault<z.ZodBoolean>>);
export type Effects = z.infer<typeof effectsSchema>;
export const allEffects = Object.fromEntries(EFFECTS.map((effect) => [effect, true])) as Effects;

export const roles = ["before", "process", "after"] as const;
export const speeds = ["normal", "fast", "slow", "ramp"] as const;
export const transitions = ["cut", "fade", "flash", "whip", "glitch"] as const;

/** Source seconds consumed per output second. */
export const SPEED_RATE: Record<(typeof speeds)[number], number> = { normal: 1, fast: 2, slow: 0.5, ramp: 1.16 };

export const assetId = z.uuid();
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
  /** Short on-screen caption, shown when Captions is on. */
  caption: z.string().trim().max(32).nullable().default(null),
}).refine((clip) => clip.kind === "image" || clip.start + sourceSeconds(clip) <= clip.sourceLength + 0.01);

export const projectSchema = z.object({
  clips: z.array(clipSchema).max(MAX_CLIPS),
  logo: z.boolean(),
  enhanceAfter: z.boolean().default(false),
  effects: effectsSchema.default(allEffects),
  introText: z.string().trim().max(24).default("PRESENTS"),
  ctaTitle: z.string().trim().max(28).default("BOOK YOUR DETAIL"),
  ctaSubtitle: z.string().trim().max(28).default("DM US NOW"),
}).refine((project) => new Set(project.clips.map((clip) => clip.id)).size === project.clips.length);

export type Clip = z.infer<typeof clipSchema>;
export type Project = z.infer<typeof projectSchema>;
export type Role = (typeof roles)[number];
export type Suggestion = { style: string; search: string; bpm: number; section: string; sync: string; time: number; examples?: string[] };
export type Removed = { name: string; reason: string };
export type CostSummary = { reel: number; month: number };

export const emptyProject: Project = {
  clips: [], logo: true, enhanceAfter: false, effects: allEffects,
  introText: "PRESENTS", ctaTitle: "BOOK YOUR DETAIL", ctaSubtitle: "DM US NOW",
};

/** Whether a clip may be graded, brightened or AI-animated. Before shots always stay original. */
export function canEnhance(project: Pick<Project, "enhanceAfter">, clip: Pick<Clip, "role">) {
  return project.enhanceAfter && clip.role === "after";
}

export type Speed = (typeof speeds)[number];

export function sourceSeconds(clip: { kind: "image" | "video"; length: number; speed: Speed }) {
  return clip.kind === "image" ? clip.length : clip.length * SPEED_RATE[clip.speed];
}

/** Seconds the intro and end card add on top of the clips. */
export function fixedSeconds(project: Pick<Project, "clips" | "logo" | "effects">) {
  if (!project.clips.length) return 0;
  return (project.logo ? LOGO_SECONDS : 0) + (project.effects.intro ? INTRO_SECONDS : 0);
}

export function totalSeconds(project: Project) {
  return project.clips.reduce((total, clip) => total + clip.length, 0) + fixedSeconds(project);
}

/** The strongest after shot (the last one), used behind the logo intro and the ending. */
export function heroClip(project: Pick<Project, "clips">) {
  return project.clips.findLast((clip) => clip.role === "after") ?? null;
}

/** Seconds of video sent for neon streaks: the shot's length, kept within what the model accepts. */
export function neonSeconds(clip: Pick<Clip, "kind" | "length" | "speed" | "sourceLength">) {
  const wanted = Math.min(NEON_MAX_SECONDS, Math.max(NEON_MIN_SECONDS, Math.ceil(clip.length * 10) / 10));
  if (clip.kind === "image") return wanted;
  return Math.min(wanted, Math.floor(clip.sourceLength / SPEED_RATE[clip.speed] * 10) / 10);
}

/** Where the neon footage starts: the shot's own start, moved earlier when too little video is left after it. */
export function neonStart(clip: Pick<Clip, "kind" | "start" | "length" | "speed" | "sourceLength">) {
  if (clip.kind === "image") return 0;
  return Math.max(0, Math.min(clip.start, clip.sourceLength - neonSeconds(clip) * SPEED_RATE[clip.speed] - 0.02));
}

/** Why a shot can't get neon streaks, or null if it can. */
export function neonProblem(project: Pick<Project, "enhanceAfter">, clip: Clip) {
  if (!canEnhance(project, clip)) return "only after shots can get neon streaks, with Enhance after shots on";
  if (clip.generated) return "this shot is already AI-generated";
  if (clip.kind === "video" && clip.sourceLength / SPEED_RATE[clip.speed] < NEON_MIN_SECONDS) {
    return `the video is under ${NEON_MIN_SECONDS} seconds long${clip.speed === "normal" ? "" : " at this speed"}, and the neon AI needs at least ${NEON_MIN_SECONDS}`;
  }
  return null;
}

export function neonCost(clip: Pick<Clip, "kind" | "length" | "speed" | "sourceLength">) {
  return Math.round(neonSeconds(clip) * NEON_USD_PER_SECOND * 1000) / 1000;
}

export function exceedsReelLimit(project: Project) {
  return totalSeconds(project) > MAX_REEL_SECONDS + 1e-9;
}

export function clipDefaults(asset: string, name: string, kind: Clip["kind"], sourceLength = 2): Clip {
  return {
    id: crypto.randomUUID(), asset, kind, name: name.slice(0, 200), start: 0,
    length: Math.min(sourceLength, kind === "image" ? 2 : 8),
    sourceLength, brightness: 0, volume: 100, transition: "cut", motion: false, generated: false,
    role: null, speed: "normal", punch: false, caption: null,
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
