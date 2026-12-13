"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import {
  ArrowLeft, ArrowRight, Check, ChevronRight, CircleCheck, Clapperboard, Download, FolderOpen, GripHorizontal, ImageIcon, ImagePlus,
  LoaderCircle, Play, Share2, Shuffle, Sparkles, Trash2, Undo2, Upload, Video, X,
} from "lucide-react";
import {
  ANIMATION_COST_USD, INTRO_SECONDS, neonCost, neonProblem, MAX_CLIPS, MAX_FILE_BYTES, MIN_CLIP_SECONDS,
  REEL_BUDGET_USD, allEffects, canEnhance, clipDefaults, emptyProject, exceedsReelLimit, formatTime, formatUsd,
  projectSchema, setClipDuration, sourceSeconds, totalSeconds,
  type Clip, type CostSummary, type Project, type Removed, type Role, type Suggestion,
} from "@/lib/video/project";
import { DriveThumbnail } from "@/components/admin/drive-thumbnail";
import { useSortableRow } from "@/components/admin/sortable-row";
import { EditorGuide } from "@/components/admin/editor-guide";
import { VersionsPanel } from "@/components/admin/versions-panel";
import { captionFont, makeOverlays } from "@/lib/video/overlays";

const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 text-sm font-medium text-white transition hover:bg-white/10 active:scale-[.98] disabled:pointer-events-none disabled:opacity-40";
const input = "min-h-11 w-full rounded-lg border border-white/15 bg-black/25 px-3 text-base text-white placeholder:text-zinc-500";
const panel = "min-w-0 rounded-xl border border-white/10 bg-[#15151b]";

type Asset = { asset: string; url: string };
type DriveFile = { id: string; name: string; mimeType: string; size?: string };
type DrivePage = { files: DriveFile[]; nextPageToken?: string };
type FolderPicker = { trail: DriveFile[]; folders: DriveFile[]; files: number; next?: string };
type DriveSource = { id: string; name: string };
type Gathered = {
  folder: DriveSource; total: number; tooLarge: number; limit: number; costs: CostSummary | null;
  files: { id: string; name: string; mimeType: string; size: number }[];
};
type Plan = { project: Project; note: string; removed: Removed[]; animate: string[]; neon: string[]; costs: CostSummary | null };
type ReelExport = Asset & { suggestions: Suggestion[]; thumbnail?: string | null };
/** One exported version of the reel, kept so revisions can be compared and restored. */
type Version = {
  id: string; n: number; at: number; label: string; asset: string; url: string; signedAt: number; seconds: number; project: Project;
  /** The reel this version belongs to and its name (the Drive folder, like “Alfa Romeo Brera”); numbering restarts for each reel. */
  reel?: string; title?: string; thumbnail?: string | null;
};
/** “Alfa Romeo Brera V2”, or “Reel V2” when the reel has no name yet. */
function versionName(version: Pick<Version, "n" | "title">) {
  return `${version.title?.trim() || "Reel"} V${version.n}`;
}
const MAX_VERSIONS = 12;
/** Reel lengths offered under the prompt, in seconds including the logo card; null lets the AI decide. */
const LENGTHS = [null, 15, 30, 45, 60] as const;
const URL_LIFETIME_MS = 50 * 60_000;
type Ticket = { id: string; signature: string; costs: CostSummary };
type JobFile = Asset & { signedAt: number; name: string; kind: Clip["kind"] };
/** A running AI reel, saved after every step so it can carry on after the phone pauses or reloads the page. */
type Job = {
  kind: "create" | "revise"; reel: string; name: string; prompt: string; source: DriveSource | null; seconds: number | null;
  stage: "gather" | "plan" | "animate" | "neon" | "render" | "finish";
  gathered?: Gathered; imported?: Record<string, JobFile | null>; summary?: string;
  timeline?: Project; plan?: { note: string; removed: Removed[]; animate: string[]; neon: string[] };
  tickets: Record<string, { id: string; signature: string }>; handled: string[]; problems: string[]; started: number;
};
const JOB_STEPS: Record<Job["stage"], string> = {
  gather: "Getting files from Drive", plan: "Planning the edit", animate: "AI photo motion", neon: "AI neon streaks",
  render: "Rendering the video", finish: "Finishing",
};
type Animation = { id: string; signature: string; clip: Clip };
type Report = { seconds: number; note: string; removed: Removed[]; skipped: string[]; cost: number | null };
type Frame = { id: string; at: number | null; jpeg: string };

/**
 * Example prompts to start from, mixed across four styles: before → after, calm and satisfying, fast and energetic,
 * and premium/cinematic. Three show at a time; Shuffle swaps in others. Ordered so neighbours differ in style.
 */
const EXAMPLES = [
  "Classic transformation: dirty before shots first, a few quick process clips, then a big slow-mo reveal of the finished car. Caption the reveal.",
  "Calm and satisfying: slow-mo foam and water beading, smooth fades between shots, no captions. Let every shot breathe.",
  "Fast and energetic: quick cuts on the beat, speed ramps and flash cuts, short punchy captions, under 15 seconds.",
  "Premium and cinematic: moody colour grade on the after shots, slow reveals, glitch logo intro, end on the best shine shot.",
  "Before vs after back to back: each dirty shot followed straight away by the clean version, flash cut between them, captions BEFORE and AFTER.",
  "Relaxing deep clean: smooth pacing, slow-mo on the pressure washer and the rinse, a soft ending on the finished paint. No text.",
  "Hype reel: open with the logo, whip and glitch transitions, speed ramps into every reveal, bold captions, book-now ending.",
  "Showroom finish: start on the cleanest after shot, slow-mo over the paint and wheels, rich colour, a single caption at the end.",
  "Rescue story: open on the dirtiest shot with the caption THIS WAS BAD, show the work, end with the reveal and the caption WORTH IT.",
  "Quiet details: close-ups of wheels, badges and seats, slow and smooth, no captions, ending on the logo.",
  "15-second teaser: only the best moments, fast cuts, one speed ramp into the final reveal, no captions.",
  "Night vibe: dark moody grade, glitch logo intro, glowing captions, AI neon streaks on the best after shot, book-now ending.",
  "Interior makeover: dirty seats and carpets first, the cleaning, then the fresh interior in slow-mo. Captions INSIDE & OUT.",
  "Oddly satisfying: the most satisfying cleaning moments only, foam, suds and drips, slow-mo and smooth fades.",
  "Use my newest Drive folder: before → after story, quick cuts, a slow-mo reveal at the end and the book-now ending.",
  "Countdown style: three quick before shots, three quick process shots, then one long after shot, flash cuts between them.",
  "Luxury feel: slow and elegant, after shots only, a glossy grade, bring the photos to life with AI motion, logo at the end.",
];

/** Example follow-up changes, shown once a reel exists. */
const CHANGE_EXAMPLES = [
  "Make it shorter and punchier, under 15 seconds.",
  "Slow it down and use smooth fades instead of hard cuts.",
  "Remove the captions.",
  "Put the best after shot first as a hook, then tell the story.",
  "Add a caption on the final reveal that says SHINE RESTORED.",
  "Use more slow-mo on the shine shots.",
  "Add AI neon streaks to the last after shot.",
  "Give the after shots a moodier, cinematic grade.",
  "Cut the process shots and focus on before and after.",
];


const ROLE_LABELS: Record<Role, string> = { before: "Before", process: "Process", after: "After" };
const ROLE_STYLES: Record<Role, string> = {
  before: "bg-amber-400/20 text-amber-200",
  process: "bg-sky-400/20 text-sky-200",
  after: "bg-emerald-400/20 text-emerald-200",
};
const MAX_FRAMES = 48;
const GUIDE_KEY = "qtm-video-guide";
function subscribeGuide(callback: () => void) {
  window.addEventListener(GUIDE_KEY, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(GUIDE_KEY, callback);
    window.removeEventListener("storage", callback);
  };
}
const wide = "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-base font-semibold text-white transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300 disabled:opacity-50";
const HISTORY_LIMIT = 40;

const OFFLINE = "Couldn't reach the server. Fix: check your phone has signal or Wi-Fi, then try again.";

async function api<T>(operation: string, data: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/admin/video/${operation}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  } catch {
    throw new Error(OFFLINE);
  }
  const result = await response.json().catch(() => null);
  if (response.ok && result) return result as T;
  if (result?.error) throw new Error(result.error);
  throw new Error(httpProblem(response.status));
}

/** Errors from the hosting platform itself, before the app could answer. */
function httpProblem(status: number) {
  if (status === 401 || status === 403) return "Your admin session expired. Fix: reload the page and sign in again.";
  if (status === 413) return "Too much data was sent at once. Fix: remove a few clips, or split the reel into two.";
  if (status === 504 || status === 408) return "The server ran out of time (5-minute limit). Fix: use fewer or shorter clips, then try again.";
  if (status === 429) return "Too many requests in a row. Fix: wait a minute and try again.";
  if (status >= 500) return `The server crashed (HTTP ${status}). Fix: try again; if it repeats, send this message to the developer.`;
  return `The server answered with HTTP ${status}. Fix: reload the page and try again.`;
}

function readDuration(url: string) {
  return new Promise<number>((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    const timeout = window.setTimeout(() => finish(undefined, "timeout"), 12_000);
    function finish(seconds?: number, problem?: "timeout" | "format" | "network") {
      window.clearTimeout(timeout);
      video.removeAttribute("src");
      video.load();
      if (seconds && Number.isFinite(seconds) && seconds >= MIN_CLIP_SECONDS && seconds <= 3600) return resolve(seconds);
      if (seconds && seconds < MIN_CLIP_SECONDS) return reject(new Error(`The video is only ${seconds.toFixed(2)}s long; clips must be at least ${MIN_CLIP_SECONDS}s. Fix: use a longer clip.`));
      if (seconds && seconds > 3600) return reject(new Error("The video is over an hour long. Fix: trim it on your phone first."));
      reject(new Error(problem === "format"
        ? "This browser can't play the video's format (often iPhone HEVC or a screen recording). Fix: on iPhone set Settings → Camera → Formats → Most Compatible, or re-export the clip as MP4."
        : problem === "network"
          ? "The video stopped downloading. Fix: check your connection, then remove the clip and add it again."
          : "The video took over 12 seconds to open. Fix: check your connection and try again, or use a shorter clip."));
    }
    video.onloadedmetadata = () => finish(video.duration);
    video.onerror = () => finish(undefined, video.error?.code === MediaError.MEDIA_ERR_NETWORK ? "network" : "format");
    video.src = url;
  });
}

function loadMedia<T extends HTMLImageElement | HTMLVideoElement>(source: T, url: string) {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(reject, 6000);
    const ready = () => { clearTimeout(timeout); resolve(); };
    source.onerror = () => { clearTimeout(timeout); reject(); };
    if (source instanceof HTMLVideoElement) source.onloadedmetadata = ready;
    else source.onload = ready;
    source.src = url;
  });
}

function seek(video: HTMLVideoElement, time: number) {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(reject, 4000);
    video.onseeked = () => { clearTimeout(timeout); resolve(); };
    video.currentTime = time;
  });
}

function snapshot(source: HTMLImageElement | HTMLVideoElement) {
  return snapshotSized(source, 216, 0.62)?.jpeg ?? null;
}

function snapshotSized(source: HTMLImageElement | HTMLVideoElement, maxSide: number, quality: number) {
  const [width, height] = source instanceof HTMLVideoElement
    ? [source.videoWidth, source.videoHeight] : [source.naturalWidth, source.naturalHeight];
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  // Busy, detailed photos compress poorly; step the quality down to stay well inside the request limits.
  let jpeg = canvas.toDataURL("image/jpeg", quality);
  for (let next = quality - 0.12; jpeg.length > maxSide * 300 && next > 0.3; next -= 0.12) jpeg = canvas.toDataURL("image/jpeg", next);
  return { jpeg, width: canvas.width, height: canvas.height };
}

/** One frame per photo and four frames spread across each whole video, so the AI can pick the best moment. */
async function sampleFrames(clip: Clip, url: string | undefined, budget: number): Promise<Frame[]> {
  if (!url || budget <= 0) return [];
  const source = clip.kind === "image" ? new Image() : document.createElement("video");
  source.crossOrigin = "anonymous";
  const frames: Frame[] = [];
  try {
    if (source instanceof HTMLVideoElement) {
      source.preload = "auto";
      source.muted = true;
    }
    await loadMedia(source, url);
    if (source instanceof HTMLImageElement) {
      const jpeg = snapshot(source);
      if (jpeg) frames.push({ id: clip.id, at: null, jpeg });
      return frames;
    }
    for (const fraction of [0.125, 0.375, 0.625, 0.875].slice(0, budget)) {
      const at = Math.round(clip.sourceLength * fraction * 10) / 10;
      try {
        await seek(source, at);
        const jpeg = snapshot(source);
        if (jpeg) frames.push({ id: clip.id, at, jpeg });
      } catch {
        // Skip a frame this browser can't seek to.
      }
    }
    return frames;
  } catch {
    return frames;
  } finally {
    source.removeAttribute("src");
    if (source instanceof HTMLVideoElement) source.load();
  }
}

async function sampleProject(project: Project, urls: Record<string, string>) {
  const frames: Frame[] = [];
  for (const clip of project.clips) {
    frames.push(...await sampleFrames(clip, urls[clip.asset], MAX_FRAMES - frames.length));
  }
  return frames;
}

async function waitForAnimation(ticket: { id: string; signature: string }, minutes = 6) {
  // Checks at least once after the deadline, so a job that finished while the phone was away is still picked up.
  const deadline = Date.now() + minutes * 60_000;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 4500));
    const result = await api<Asset | { pending: true }>("animation-status", ticket);
    if (!("pending" in result)) return result;
    if (Date.now() > deadline) break;
  }
  throw new Error(`fal.ai hadn't finished the AI clip after ${minutes} minutes. Fix: try again later.`);
}

/** Only called from event handlers; kept outside the component so render stays pure. */
function timestamp() {
  return Date.now();
}

function formatRemaining(seconds: number) {
  if (seconds < 10) return "a few seconds";
  if (seconds < 60) return `${Math.round(seconds / 5) * 5} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

function megabytes(bytes: number) {
  return `${Math.round(bytes / 1e6)} MB`;
}

function playbackRate(clip: Clip) {
  return clip.speed === "fast" ? 2 : clip.speed === "slow" ? 0.5 : 1;
}

/** A generated motion clip takes the place of the photo it came from and keeps its tag. */
function generatedClip(photo: Clip, asset: string, sourceLength: number): Clip {
  return {
    ...clipDefaults(asset, `${photo.name} (AI motion)`.slice(0, 200), "video", sourceLength),
    generated: true, volume: 0, role: photo.role,
  };
}

/** A shot remade by fal.ai with neon streaks. */
function neonClip(original: Clip, asset: string, sourceLength: number): Clip {
  return setClipDuration({
    ...clipDefaults(asset, `${original.name} (AI neon)`.slice(0, 200), "video", sourceLength),
    generated: true, volume: 0, role: original.role, transition: original.transition, caption: original.caption,
  }, original.length);
}

type PreviewAudio = {
  context: AudioContext;
  media: HTMLVideoElement;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
};

function setPreviewLevel(media: HTMLVideoElement, level: number, graph: PreviewAudio | null) {
  media.muted = level === 0;
  if (graph?.media === media) {
    graph.gain.gain.value = level;
  } else {
    media.volume = level;
  }
}

function TimelineClip({ clip, index, url, selected, disabled, onSelect }: {
  clip: Clip; index: number; url?: string; selected: boolean; disabled: boolean; onSelect: () => void;
}) {
  const { setNodeRef, style, isDragging, dragHandleProps } = useSortableRow(clip.id, disabled);
  const surface = selected ? "border-violet-400 bg-violet-500/20" : "border-white/10 bg-white/5";

  const KindIcon = clip.kind === "image" ? ImageIcon : Video;
  const kindLabel = clip.generated ? "AI motion clip" : clip.kind === "image" ? "Photo" : "Video clip";

  return <div ref={setNodeRef} style={style} className={`relative flex h-48 w-28 shrink-0 snap-start flex-col overflow-hidden rounded-xl border-2 sm:h-52 sm:w-32 ${surface} ${isDragging ? "z-10 opacity-80" : ""}`}>
    <button type="button" disabled={disabled} aria-pressed={selected} onClick={onSelect} aria-label={`${kindLabel} ${index + 1}: ${clip.name}, ${formatTime(clip.length)}`}
      className="relative min-h-0 flex-1 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-300">
      {url && (clip.kind === "image"
        // eslint-disable-next-line @next/next/no-img-element
        ? <img alt="" src={url} className="pointer-events-none absolute inset-0 h-full w-full object-cover" />
        : <video src={`${url}#t=${(clip.start + 0.1).toFixed(2)}`} muted playsInline preload="metadata" aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover" />)}
      <span className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/85" aria-hidden="true" />
      <span className="absolute top-1.5 left-1.5 grid size-6 place-items-center rounded-full bg-black/70 text-[11px] font-semibold tabular-nums text-white" aria-hidden="true">{index + 1}</span>
      <span className={`absolute top-1.5 right-1.5 flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${clip.generated ? "bg-violet-600 text-white" : clip.kind === "image" ? "bg-sky-500/90 text-black" : "bg-amber-400/90 text-black"}`}
        aria-hidden="true" title={kindLabel}>
        {clip.generated ? <Sparkles className="size-3" /> : <KindIcon className="size-3" />}
        {clip.generated ? "AI" : clip.kind === "image" ? "Photo" : "Video"}
      </span>
      <span className="absolute inset-x-0 bottom-0 space-y-1 p-2" aria-hidden="true">
        <span className="block truncate text-xs font-medium text-white">{clip.name}</span>
        <span className="flex items-center gap-1.5 text-[11px] tabular-nums text-zinc-200">
          {clip.role && <span className={`rounded px-1 font-medium ${ROLE_STYLES[clip.role]}`}>{ROLE_LABELS[clip.role]}</span>}
          {formatTime(clip.length)}
        </span>
      </span>
    </button>
    <button type="button" disabled={disabled}
      {...dragHandleProps?.attributes} {...dragHandleProps?.listeners}
      aria-label={`Reorder clip ${index + 1}: ${clip.name}`}
      className="relative flex h-9 shrink-0 touch-none cursor-grab items-center justify-center gap-1 border-t border-white/10 bg-black/40 text-[11px] text-zinc-300 hover:bg-white/10 active:cursor-grabbing focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-300 disabled:cursor-default disabled:opacity-40">
      <GripHorizontal className="size-4" aria-hidden="true" /> Drag
    </button>
  </div>;
}

export function VideoEditor({ userId, driveConnected, animationEnabled }: {
  userId: string; driveConnected: boolean; animationEnabled: boolean;
}) {
  const [project, setProject] = useState<Project>(emptyProject);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [command, setCommand] = useState("");
  // Which three example prompts are showing; Shuffle picks others.
  const [shownExamples, setShownExamples] = useState([0, 1, 2]);
  const [previousSongs, setPreviousSongs] = useState<string[]>([]);
  const [exported, setExported] = useState<ReelExport | null>(null);
  const [lastRendered, setLastRendered] = useState<(Asset & { seconds: number }) | null>(null);
  const [previewScrolledPast, setPreviewScrolledPast] = useState(false);
  const [dockDismissed, setDockDismissed] = useState(false);
  const [shareFile, setShareFile] = useState<File | null>(null);
  const [drive, setDrive] = useState<DrivePage | null>(null);
  const [folderTrail, setFolderTrail] = useState<DriveFile[]>([]);
  // A Drive folder to make the next reel from; the AI picks the best files in it.
  const [driveSource, setDriveSource] = useState<DriveSource | null>(null);
  const [folderPicker, setFolderPicker] = useState<FolderPicker | null>(null);
  const [animation, setAnimation] = useState<Animation | null>(null);
  const [previewExport, setPreviewExport] = useState(false);
  const [sharedPreviewVolume, setSharedPreviewVolume] = useState<number | null>(null);
  const [driveLink, setDriveLink] = useState("");
  const [reelId, setReelId] = useState<string>(() => crypto.randomUUID());
  const [reelName, setReelName] = useState("");
  const [costs, setCosts] = useState<CostSummary | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [historySize, setHistorySize] = useState(0);
  const [versions, setVersions] = useState<Version[]>([]);
  const [reelLength, setReelLength] = useState<number | null>(null);
  const [compare, setCompare] = useState<[string, string] | null>(null);
  const [progress, setProgress] = useState<{ fraction: number; remaining: number | null } | null>(null);
  // Shown until the owner turns it off; the choice is remembered on this device.
  const guide = useSyncExternalStore(subscribeGuide, () => localStorage.getItem(GUIDE_KEY) !== "off", () => false);
  function toggleGuide(on: boolean) {
    localStorage.setItem(GUIDE_KEY, on ? "on" : "off");
    window.dispatchEvent(new Event(GUIDE_KEY));
  }
  const urlsRef = useRef(urls);
  useEffect(() => { urlsRef.current = { ...urlsRef.current, ...urls }; }, [urls]);
  const history = useRef<Project[]>([]);
  const lastHistoryPush = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const drivePanel = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const previewFrame = useRef<HTMLDivElement>(null);
  const renderedVideo = useRef<HTMLVideoElement>(null);
  const previewAudio = useRef<PreviewAudio | null>(null);
  const storageKey = `qtm-video-draft:${userId}`;
  const selected = project.clips.find((clip) => clip.id === selectedId) ?? project.clips[0];
  const selectedIndex = project.clips.indexOf(selected);
  const duration = totalSeconds(project);
  const overRenderLimit = exceedsReelLimit(project);
  const previewVolume = Math.min(1, (sharedPreviewVolume ?? selected?.volume ?? 100) / 100);
  const suggestions = exported?.suggestions ?? [];
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const latest = useRef(project);
  useEffect(() => { latest.current = project; }, [project]);
  const jobKey = `${storageKey}:job`;
  const jobRef = useRef<Job | null>(null);
  const jobRunning = useRef(false);
  const wasHidden = useRef(false);
  const [jobStage, setJobStage] = useState<{ stage: Job["stage"]; kind: Job["kind"]; drive: boolean } | null>(null);
  const creatingReel = jobStage?.kind === "create";
  // The status message scrolls away; a slim copy stays pinned to the top while the AI works.
  const statusBox = useRef<HTMLDivElement>(null);
  const [statusInView, setStatusInView] = useState(true);
  useEffect(() => {
    const box = statusBox.current;
    if (!box) return;
    const observer = new IntersectionObserver(([entry]) => setStatusInView(entry.isIntersecting));
    observer.observe(box);
    return () => observer.disconnect();
  });

  // Note when the page goes into the background, so a step that fails meanwhile is retried instead of reported.
  useEffect(() => {
    const onChange = () => {
      if (document.hidden) wasHidden.current = true;
      else if (jobRef.current && !jobRunning.current) void runJob();
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  });

  // A job that was running when the page was closed or reloaded carries on once the draft is back.
  useEffect(() => {
    if (!loaded || jobRef.current) return;
    let saved: Job | null = null;
    try { saved = JSON.parse(localStorage.getItem(jobKey) ?? "null"); } catch { saved = null; }
    if (!saved?.stage || !saved.reel) return;
    if (timestamp() - saved.started > 6 * 3600_000) { localStorage.removeItem(jobKey); return; }
    saveJob({ ...saved, name: saved.name ?? "" });
    setReelId(saved.reel);
    setReelName(saved.name ?? "");
    setNote("Picking up your AI reel where it left off…");
    void runJob();
    // Runs once when the draft has loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  useEffect(() => {
    const frame = previewFrame.current;
    if (!frame) return;
    const observer = new IntersectionObserver(([entry]) => {
      setPreviewScrolledPast(!entry.isIntersecting && entry.boundingClientRect.bottom <= (entry.rootBounds?.top ?? 0));
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    async function restore() {
      try {
        const saved = localStorage.getItem(storageKey);
        if (!saved) return;
        const data = JSON.parse(saved);
        const parsed = projectSchema.safeParse(data.project);
        if (!parsed.success || !active) return;
        setProject(parsed.data);
        if (typeof data.sharedPreviewVolume === "number" && data.sharedPreviewVolume >= 0 && data.sharedPreviewVolume <= 100) {
          setSharedPreviewVolume(data.sharedPreviewVolume);
        }
        if (Array.isArray(data.previousSongs)) {
          setPreviousSongs(data.previousSongs.filter((title: unknown) => typeof title === "string" && title.length <= 120).slice(0, 4));
        }
        if (LENGTHS.includes(data.reelLength)) setReelLength(data.reelLength);
        if (typeof data.reelId === "string" && /^[\da-f-]{36}$/i.test(data.reelId)) setReelId(data.reelId);
        if (typeof data.reelName === "string") setReelName(data.reelName.slice(0, 80));
        if (Array.isArray(data.versions)) {
          // Signed links expire, so saved versions get fresh ones when they're played.
          setVersions(data.versions.flatMap((item: Version) => {
            const saved = projectSchema.safeParse(item?.project);
            return saved.success && typeof item.asset === "string" && typeof item.label === "string"
              ? [{ ...item, project: saved.data, signedAt: 0, thumbnail: typeof item.thumbnail === "string" && item.thumbnail.startsWith("data:image/") ? item.thumbnail : null }] : [];
          }).slice(0, MAX_VERSIONS));
        }
        if (typeof data.animation?.id === "string" && typeof data.animation.signature === "string" && data.animation.clip) {
          setAnimation(data.animation);
        }
        const assets = [...new Set(parsed.data.clips.map((clip) => clip.asset))];
        const fetched = await Promise.allSettled(assets.map(async (asset) => {
          const { url } = await api<{ url: string }>("sign", { asset });
          return [asset, url];
        }));
        if (active) {
          setUrls(Object.fromEntries(fetched.flatMap((result) => result.status === "fulfilled" ? [result.value] : [])));
          const missing = fetched.flatMap((result, index) => result.status === "rejected" ? [assets[index]] : []);
          if (missing.length) {
            const names = parsed.data.clips.filter((clip) => missing.includes(clip.asset)).map((clip) => `“${clip.name}”`);
            setError(`${names.join(", ")} couldn't be reopened from storage (the files may have been deleted). Fix: remove ${names.length > 1 ? "those clips" : "that clip"} and add ${names.length > 1 ? "them" : "it"} again.`);
          }
        }
      } catch {
        if (active) setError("The saved draft on this device is damaged or from an older version. Fix: tap New reel and add your media again.");
      } finally {
        if (active) setLoaded(true);
      }
    }
    void restore();
    return () => { active = false; };
  }, [storageKey]);

  // Versions exported before thumbnails were kept get one, one at a time.
  const thumbTried = useRef(new Set<string>());
  const [thumbTick, setThumbTick] = useState(0);
  useEffect(() => {
    if (!loaded) return;
    const missing = versions.find((item) => !item.thumbnail && !thumbTried.current.has(item.id));
    if (!missing) return;
    thumbTried.current.add(missing.id);
    const at = Math.min((missing.project.effects.intro ? INTRO_SECONDS : 0) + 1, Math.max(0, missing.seconds - 0.5));
    api<{ thumbnail: string | null }>("thumbnail", { asset: missing.asset, at }).then(({ thumbnail }) => {
      if (thumbnail) setVersions((all) => all.map((item) => item.id === missing.id ? { ...item, thumbnail } : item));
    }).catch(() => setThumbTick((tick) => tick + 1));
  }, [loaded, versions, thumbTick]);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ project, previousSongs, animation, sharedPreviewVolume, reelId, reelName, versions, reelLength }));
    } catch {
      // Editing remains available when this browser disables local storage.
    }
  }, [loaded, storageKey, project, previousSongs, animation, sharedPreviewVolume, reelId, reelName, versions, reelLength]);

  useEffect(() => {
    if (!loaded) return;
    let active = true;
    api<CostSummary>("costs", { reel: reelId }).then((summary) => { if (active) setCosts(summary); }).catch(() => undefined);
    return () => { active = false; };
  }, [loaded, reelId]);

  useEffect(() => {
    const current = video.current;
    if (!current || !selected || selected.kind !== "video") return;
    setPreviewLevel(current, previewVolume, previewAudio.current);
    current.playbackRate = playbackRate(selected);
    if (current.readyState >= 1 && (current.currentTime < selected.start || current.currentTime >= selected.start + sourceSeconds(selected))) {
      current.currentTime = selected.start;
    }
  }, [selected, previewVolume]);

  useEffect(() => () => {
    void previewAudio.current?.context.close().catch(() => undefined);
    previewAudio.current = null;
  }, []);

  function setupPreviewAudio(media: HTMLVideoElement, level: number) {
    const current = previewAudio.current;
    setPreviewLevel(media, level, current);
    if (current?.media === media) {
      void current.context.resume().catch(() => undefined);
      return;
    }
    if (level === 0 || media.volume === level || !window.AudioContext) return;

    // iOS Safari can ignore assignments to the video element's volume.
    try {
      const context = current?.context ?? new AudioContext();
      const gain = context.createGain();
      const source = context.createMediaElementSource(media);
      current?.source.disconnect();
      current?.gain.disconnect();
      gain.gain.value = level;
      source.connect(gain).connect(context.destination);
      previewAudio.current = { context, media, source, gain };
      void context.resume().catch(() => undefined);
    } catch {
      // The browser's own volume and mute controls remain available.
    }
  }

  useEffect(() => {
    if (!animation) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!animation) return;
      try {
        const result = await api<Asset | { pending: true }>("animation-status", { id: animation.id, signature: animation.signature });
        if (!active) return;
        if ("pending" in result) {
          timer = setTimeout(poll, 4500);
          return;
        }
        const clip = generatedClip(animation.clip, result.asset, await readDuration(result.url));
        if (!active) return;
        setUrls((all) => ({ ...all, [result.asset]: result.url }));
        setProject((current) => {
          const index = current.clips.findIndex((item) => item.id === animation.clip.id);
          const clips = [...current.clips];
          clips.splice(index < 0 ? clips.length : index + 1, 0, clip);
          return { ...current, clips };
        });
        setSelectedId(clip.id);
        setExported(null);
        setNote("Generated motion added. Review the car’s details before exporting.");
        setAnimation(null);
      } catch (reason) {
        if (active) {
          setError(reason instanceof Error ? reason.message : "The photo animation failed for an unknown reason. Fix: try again, or keep the still photo.");
          setAnimation(null);
        }
      }
    }
    timer = setTimeout(poll, 3500);
    return () => { active = false; clearTimeout(timer); };
  }, [animation]);

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label);
    setError("");
    setNote("");
    try { await work(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : `${label.replace(/…$/, "")} failed for an unknown reason. Fix: try again; if it repeats, reload the page.`); }
    finally { setBusy(""); setProgress(null); }
  }

  function change(update: (value: Project) => Project, checkpoint = false) {
    const now = timestamp();
    // Slider drags fire many changes; keep one undo step per burst.
    if (checkpoint || now - lastHistoryPush.current > 800) {
      history.current = [...history.current, latest.current].slice(-HISTORY_LIMIT);
      setHistorySize(history.current.length);
    }
    lastHistoryPush.current = checkpoint ? 0 : now;
    setProject(update);
    setExported(null);
    setShareFile(null);
    setDriveLink("");
  }

  function undo() {
    const previous = history.current.at(-1);
    if (!previous || !loaded || busy || animation) return;
    history.current = history.current.slice(0, -1);
    setHistorySize(history.current.length);
    lastHistoryPush.current = 0;
    setProject(previous);
    setExported(null);
    setShareFile(null);
    setDriveLink("");
    setNote("Undone.");
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function reorder(from: number, to: number) {
    if (from < 0 || to < 0 || to >= project.clips.length || from === to) return;
    change((current) => ({ ...current, clips: arrayMove(current.clips, from, to) }));
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (over) {
      reorder(project.clips.findIndex((clip) => clip.id === active.id), project.clips.findIndex((clip) => clip.id === over.id));
    }
  }

  async function addMedia(media: Asset, name: string, kind: Clip["kind"]) {
    const sourceLength = kind === "video" ? await readDuration(media.url) : 2;
    const clip = clipDefaults(media.asset, name, kind, sourceLength);
    setUrls((all) => ({ ...all, [media.asset]: media.url }));
    change((current) => current.clips.length < MAX_CLIPS ? { ...current, clips: [...current.clips, clip] } : current);
    setSelectedId(clip.id);
  }

  /** Upload a ready file straight to storage. */
  async function uploadFile(file: File): Promise<Asset> {
    const { asset, url } = await api<Asset>("upload", {});
    let uploaded: Response;
    try {
      uploaded = await fetch(url, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
    } catch {
      throw new Error(OFFLINE);
    }
    if (!uploaded.ok) {
      throw new Error(uploaded.status === 413
        ? "storage refused the file as too large. Fix: trim it on your phone and add it again."
        : `storage refused the upload (HTTP ${uploaded.status}). Fix: reload the page and try again.`);
    }
    const signed = await api<{ url: string }>("sign", { asset });
    return { asset, url: signed.url };
  }

  /** Upload a ready file and put it on the timeline. */
  async function storeFile(file: File, kind: Clip["kind"]) {
    await addMedia(await uploadFile(file), file.name, kind);
  }

  /** Report compression progress with an estimate of the time left, based on the speed so far. */
  function trackProgress(label: string) {
    setBusy(label);
    setProgress({ fraction: 0, remaining: null });
    const started = timestamp();
    return (fraction: number) => {
      const elapsed = (timestamp() - started) / 1000;
      setProgress({ fraction, remaining: fraction > 0.03 && elapsed > 2 ? elapsed * (1 - fraction) / fraction : null });
    };
  }

  /** Drive videos over 50 MB: stream them into the browser, compress them here, then upload the small copy. */
  async function importLargeDriveVideo(file: DriveFile) {
    const { media, name, message } = await fetchLargeDriveVideo(file);
    await addMedia(media, name, "video");
    return message;
  }

  /** Stream, compress and upload a large Drive video without putting it on the timeline. */
  async function fetchLargeDriveVideo(file: DriveFile) {
    setBusy(`Opening “${file.name}” from Drive…`);
    const access = await api<{ token: string; name: string; size: number }>("drive-stream", { id: file.id });
    const { compressDriveVideo } = await import("@/lib/video/compress");
    let compressed: File;
    try {
      compressed = await compressDriveVideo({ id: file.id, token: access.token, name: access.name },
        trackProgress(`Downloading and compressing “${access.name}”. Keep this screen on.`));
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "compressing failed for an unknown reason. Fix: try again.";
      throw new Error(`“${access.name}” couldn't be compressed: ${message.charAt(0).toLowerCase() + message.slice(1)}`);
    }
    setProgress(null);
    setBusy(`Uploading “${access.name}”…`);
    const media = await uploadFile(compressed);
    return { media, name: access.name, message: `“${access.name}” was ${megabytes(access.size)} in Drive, so it was compressed to ${megabytes(compressed.size)} on this phone.` };
  }

  async function upload(files: File[]) {
    const available = MAX_CLIPS - project.clips.length;
    const list = files.slice(0, available);
    const problems: string[] = [];
    const compressed: string[] = [];
    for (const [index, original] of list.entries()) {
      const step = `${index + 1} of ${list.length}`;
      setBusy(`Uploading ${step}`);
      try {
        const kind = original.type.startsWith("image/") ? "image" : original.type.startsWith("video/") ? "video" : null;
        if (!kind) throw new Error(`it's a ${original.type || "unknown"} file, not a photo or video. Fix: pick a JPG/PNG/HEIC photo or an MP4/MOV video.`);
        if (original.size === 0) throw new Error("the file is empty (0 bytes), often an iCloud file that hasn't downloaded. Fix: open it in Photos first so it downloads, then add it again.");
        let file = original;
        if (kind === "image") {
          const bitmap = await createImageBitmap(original).catch(() => null);
          if (!bitmap) throw new Error("the photo couldn't be opened: it's damaged, or a HEIC photo the server can't read. Fix: on iPhone set Settings → Camera → Formats → Most Compatible, or share the photo as JPEG, then add it again.");
          bitmap.close();
        }
        if (kind === "video") {
          setBusy(`Preparing video ${step}…`);
          try {
            const { prepareVideo } = await import("@/lib/video/compress");
            let report: ((fraction: number) => void) | null = null;
            const result = await prepareVideo(original, (fraction) => {
              report ??= trackProgress(`Compressing video ${step}. Keep this screen on.`);
              report(fraction);
            });
            setProgress(null);
            file = result.file;
            if (result.compressed) {
              setBusy(`Uploading ${step}`);
              if (original.size > MAX_FILE_BYTES) compressed.push(`“${original.name}” was ${megabytes(original.size)}, over the 50 MB limit, so it was compressed to ${megabytes(file.size)}.`);
            }
          } catch (reason) {
            setProgress(null);
            // A file the browser can't convert may still be usable as it is.
            if (original.size > MAX_FILE_BYTES) throw reason;
          }
        }
        if (file.size > MAX_FILE_BYTES) {
          throw new Error(`it's ${megabytes(file.size)}, over the 50 MB limit${kind === "image" ? "" : " and this browser couldn't compress it"}. Fix: ${kind === "image" ? "send it to yourself as a smaller photo (or screenshot it)" : "trim it on your phone, or export it at 1080p"} and add it again.`);
        }
        await storeFile(file, kind);
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : "the upload failed for an unknown reason. Fix: try again.";
        problems.push(`“${original.name}” wasn't added: ${message === OFFLINE ? "the upload lost connection. Fix: check your signal or Wi-Fi, then add it again." : message.charAt(0).toLowerCase() + message.slice(1)}`);
      }
    }
    if (files.length > available) problems.push(`${files.length - available} file(s) weren't added because a reel holds up to ${MAX_CLIPS} clips. Fix: remove some clips first.`);
    if (problems.length) setError([...problems, ...compressed].join(" "));
    else if (compressed.length) setNote(compressed.join(" "));
  }

  async function browse(trail: DriveFile[], page?: string) {
    const result = await api<DrivePage>("drive-list", { folder: trail.at(-1)?.id, page });
    setFolderTrail(trail);
    setDrive((current) => page && current ? { ...result, files: [...current.files, ...result.files] } : result);
  }

  /** The folder picker by the prompt: lists folders so a job folder can be chosen without scrolling up. */
  async function openFolder(trail: DriveFile[], more?: FolderPicker) {
    const result = await api<DrivePage>("drive-list", { folder: trail.at(-1)?.id, page: more?.next });
    const folders = result.files.filter((file) => file.mimeType.endsWith(".folder"));
    setFolderPicker({
      trail,
      folders: [...(more?.folders ?? []), ...folders],
      files: (more?.files ?? 0) + result.files.length - folders.length,
      next: result.nextPageToken,
    });
  }

  async function applyAiEdit(text?: string, reel = reelId, brief?: string, from = project, media = urls, seconds = reelLength) {
    // The AI decides every effect from the prompt, so all of them are available to it. Before shots still stay original.
    const base: Project = { ...from, effects: allEffects, enhanceAfter: true };
    // Frames are sent for typed edits too, so requests like “use the foam part of clip 2” can be seen.
    setBusy("Looking through your media…");
    const frames = await sampleProject(base, media);
    setBusy(text ? "Applying your changes…" : "Planning your reel…");
    const result = await api<Plan>("draft", {
      project: base, selected: null, command: text, frames, reel, brief: brief || undefined, targetSeconds: seconds ?? undefined,
    });
    change(() => result.project, true);
    if (result.costs) setCosts(result.costs);
    setDrive(null);
    setCommand("");
    return result;
  }

  async function exportReel(timeline: Project, label: string) {
    setBusy("Rendering your reel… about 1–2 minutes.");
    await render(timeline, label, reelId, reelName);
    return timeline;
  }

  /**
   * AI reels run as a saved job: each finished step is stored on this device, so the work picks up where it left off
   * after switching apps (the phone pauses the page) or after the phone reloads the page.
   */
  function saveJob(next: Job | null) {
    jobRef.current = next;
    setJobStage(next ? { stage: next.stage, kind: next.kind, drive: Boolean(next.gathered || next.stage === "gather") } : null);
    try {
      if (next) localStorage.setItem(jobKey, JSON.stringify(next));
      else localStorage.removeItem(jobKey);
    } catch {
      // Without local storage the job still runs; it just can't resume after a reload.
    }
    return next;
  }

  function patchJob(update: (job: Job) => Job) {
    const current = jobRef.current;
    return current ? saveJob(update(current))! : null;
  }

  /** Errors from the phone pausing the page or losing signal: the step is tried again once the page is back. */
  function retryable(reason: unknown) {
    return wasHidden.current || (reason instanceof Error && reason.message === OFFLINE) || reason instanceof TypeError;
  }

  function whenBack() {
    return new Promise<void>((resolve) => {
      const check = () => {
        if (document.hidden || !navigator.onLine) return;
        window.clearInterval(timer);
        window.setTimeout(resolve, 1500);
      };
      const timer = window.setInterval(check, 1000);
      check();
    });
  }

  async function startJob(kind: Job["kind"], prompt: string, source: DriveSource | null) {
    const reel = kind === "create" ? crypto.randomUUID() : reelId;
    // A new reel takes the Drive folder's name; Start over and changes keep the current name.
    const name = (kind === "create" && source?.name) || reelName;
    if (kind === "create") {
      setReelId(reel);
      setReelName(name);
      setReport(null);
    }
    // With a picked Drive folder, or an empty timeline and a prompt that names a folder, the media comes from Drive.
    const fromDrive = kind === "create" && driveConnected && Boolean(source || (!project.clips.length && prompt));
    saveJob({
      kind, reel, name, prompt, source, seconds: reelLength, stage: fromDrive ? "gather" : "plan",
      timeline: fromDrive ? undefined : project, problems: [], tickets: {}, handled: [], started: timestamp(),
    });
    setCommand("");
    await runJob();
  }

  async function runJob() {
    if (jobRunning.current || !jobRef.current) return;
    jobRunning.current = true;
    setError("");
    setNote("");
    setReport((current) => jobRef.current?.kind === "create" ? null : current);
    let tries = 0;
    try {
      while (jobRef.current) {
        wasHidden.current = document.hidden;
        try {
          await stepJob(jobRef.current);
          tries = 0;
        } catch (reason) {
          if (!retryable(reason) || tries >= 6) throw reason;
          tries++;
          setProgress(null);
          setBusy("Paused while you were away. It carries on when this page is open again…");
          await whenBack();
        }
      }
    } catch (reason) {
      const stage = jobRef.current?.stage;
      saveJob(null);
      const message = reason instanceof Error ? reason.message : "The AI reel stopped for an unknown reason. Fix: try again.";
      setError(stage === "render" ? `The AI edit is saved on your timeline. ${message} Tap Export to retry.` : message);
    } finally {
      jobRunning.current = false;
      setBusy("");
      setProgress(null);
    }
  }

  async function stepJob(job: Job) {
    if (job.stage === "gather") return gatherStep(job);
    if (job.stage === "plan") return planStep(job);
    if (job.stage === "animate") return animateStep(job);
    if (job.stage === "neon") return neonStep(job);
    if (job.stage === "render") {
      await render(job.timeline!, job.kind === "create" ? "AI reel" : job.prompt, job.reel, job.name);
      saveJob({ ...job, stage: "finish" });
      return;
    }
    const plan = job.plan!;
    if (job.kind === "revise") {
      saveJob(null);
      const skipped = job.problems.join(" ");
      setNote(`${plan.note || "Changes applied."} The new version is ready; compare it with earlier ones under Versions.${skipped ? ` ${skipped}` : ""}`);
      return;
    }
    const summary = await api<CostSummary>("costs", { reel: job.reel }).catch(() => null);
    if (summary) setCosts(summary);
    saveJob(null);
    setReport({
      seconds: totalSeconds(job.timeline!),
      note: job.summary ? `${job.summary} ${plan.note}` : plan.note,
      removed: plan.removed,
      skipped: job.problems,
      cost: summary?.reel ?? null,
    });
  }

  /** Signed links last an hour; a resumed job may need fresh ones. */
  async function freshFile(file: JobFile) {
    if (timestamp() - file.signedAt < URL_LIFETIME_MS) return file;
    const { url } = await api<{ url: string }>("sign", { asset: file.asset });
    return { ...file, url, signedAt: timestamp() };
  }

  /**
   * Make a timeline from a Drive folder: the picked one, or the one the prompt names. The server's AI picks the best
   * files when there are many; small files are copied by the server, big videos are compressed on this phone.
   */
  async function gatherStep(job: Job) {
    if (!job.gathered) {
      setBusy(job.source ? `Looking through “${job.source.name}” in Drive…` : "Finding the Drive folder you named…");
      const found = await api<Gathered>("drive-gather", { folder: job.source?.id, prompt: job.prompt, reel: job.reel });
      if (found.costs) setCosts(found.costs);
      // A folder found from the prompt names the reel, like a picked one does.
      job = patchJob((current) => ({ ...current, gathered: found, imported: {}, name: current.source?.name || found.folder.name }))!;
      setReelName(job.name);
    }
    const found = job.gathered!;
    const name = found.folder.name;
    const total = found.files.length;
    const imported = () => jobRef.current?.imported ?? {};
    const progress = () => setBusy(`Getting ${Object.keys(imported()).length} of ${total} files from “${name}”…`);
    progress();
    const keep = (id: string, file: JobFile | null, problem?: string) => {
      patchJob((current) => ({
        ...current, imported: { ...current.imported, [id]: file }, problems: problem ? [...current.problems, problem] : current.problems,
      }));
      progress();
    };
    const failure = (file: { name: string }, reason: unknown) => {
      const message = reason instanceof Error ? reason.message : "it couldn't be copied for an unknown reason.";
      return `“${file.name}” was left out: ${message.charAt(0).toLowerCase() + message.slice(1)}`;
    };
    // Small files: a few at a time on the server. Big videos: one at a time, compressed on this phone.
    const waiting = found.files.filter((file) => !(file.id in imported()));
    const small = waiting.filter((file) => file.size <= MAX_FILE_BYTES);
    const big = waiting.filter((file) => file.size > MAX_FILE_BYTES);
    let paused: unknown = null;
    await Promise.all(Array.from({ length: 3 }, async () => {
      for (let file = small.shift(); file && !paused; file = small.shift()) {
        try {
          const copy = await api<Asset & { name: string; kind: Clip["kind"] }>("drive-import", { id: file.id });
          keep(file.id, { asset: copy.asset, url: copy.url, signedAt: timestamp(), name: copy.name, kind: copy.kind });
        } catch (reason) {
          if (retryable(reason)) paused = reason;
          else keep(file.id, null, failure(file, reason));
        }
      }
    }));
    if (paused) throw paused;
    for (const file of big) {
      try {
        if (!file.mimeType.startsWith("video/")) throw new Error("it's a photo over 50 MB. Fix: download it from the Drive app and add it with Phone files.");
        const large = await fetchLargeDriveVideo({ ...file, size: String(file.size) });
        setProgress(null);
        patchJob((current) => ({ ...current, problems: [...current.problems, large.message] }));
        keep(file.id, { ...large.media, signedAt: timestamp(), name: large.name, kind: "video" });
      } catch (reason) {
        setProgress(null);
        if (retryable(reason)) throw reason;
        keep(file.id, null, failure(file, reason));
      }
    }
    setBusy("Reading the clips…");
    const media: Record<string, string> = {};
    const clips: Clip[] = [];
    for (const file of found.files) {
      const saved = imported()[file.id];
      if (!saved) continue;
      const item = await freshFile(saved);
      const sourceLength = item.kind === "video" ? await readDuration(item.url) : 2;
      clips.push(clipDefaults(item.asset, item.name, item.kind, sourceLength));
      media[item.asset] = item.url;
    }
    if (!clips.length) throw new Error(`None of the files in the Drive folder “${name}” could be copied. ${jobRef.current?.problems.join(" ") ?? ""}`);
    const timeline: Project = { ...latest.current, clips: clips.slice(0, MAX_CLIPS) };
    urlsRef.current = { ...urlsRef.current, ...media };
    setUrls((all) => ({ ...all, ...media }));
    change(() => timeline, true);
    setSelectedId(null);
    setDriveSource(null);
    const picked = found.total > total
      ? `From the Drive folder “${name}”, the AI picked ${total} of ${found.total} files.`
      : `Used all ${found.total} file${found.total > 1 ? "s" : ""} from the Drive folder “${name}”.`;
    const skippedBig = found.tooLarge
      ? ` ${found.tooLarge} file${found.tooLarge > 1 ? "s were" : " was"} too big to copy from Drive (videos over 600 MB, photos over 50 MB).` : "";
    patchJob((current) => ({ ...current, stage: "plan", timeline, summary: picked + skippedBig }));
  }

  async function planStep(job: Job) {
    const from = job.timeline ?? latest.current;
    const result = await applyAiEdit(job.kind === "revise" ? job.prompt : undefined, job.reel,
      job.kind === "create" ? job.prompt : undefined, from, urlsRef.current, job.seconds);
    patchJob((current) => ({
      ...current, stage: "animate", timeline: result.project, handled: [],
      plan: { note: result.note, removed: result.removed, animate: result.animate, neon: result.neon },
    }));
  }

  /**
   * Runs paid fal.ai jobs for the chosen shots. Tickets are saved as soon as they're issued, so a resumed job waits
   * for the same fal.ai job instead of paying for a new one.
   */
  async function falStep(job: Job, ids: string[], kind: "animate" | "neon", next: Job["stage"]) {
    const timeline = job.timeline!;
    const waiting = ids.filter((id) => !job.handled.includes(id) && timeline.clips.some((clip) => clip.id === id));
    if (waiting.length) {
      const summary = await api<CostSummary>("costs", { reel: job.reel });
      setCosts(summary);
      let left = REEL_BUDGET_USD - summary.reel;
      const chosen: Clip[] = [];
      const skipped: string[] = [];
      for (const id of waiting) {
        const clip = timeline.clips.find((item) => item.id === id)!;
        if (job.tickets[id]) { chosen.push(clip); continue; }
        const problem = kind === "neon" ? neonProblem(timeline, clip) : null;
        const cost = kind === "neon" ? neonCost(clip) : ANIMATION_COST_USD;
        if (problem) skipped.push(`“${clip.name}” didn't get neon streaks: ${problem}.`);
        else if (cost > left + 1e-9) {
          skipped.push(kind === "neon"
            ? `Neon streaks on “${clip.name}” (${formatUsd(cost)}) were skipped to stay within the ${formatUsd(REEL_BUDGET_USD)} budget.`
            : `“${clip.name}” wasn't animated, to stay within the ${formatUsd(REEL_BUDGET_USD)} budget.`);
        } else {
          left -= cost;
          chosen.push(clip);
        }
      }
      const skippedIds = waiting.filter((id) => !chosen.some((clip) => clip.id === id));
      patchJob((current) => ({ ...current, handled: [...current.handled, ...skippedIds], problems: [...current.problems, ...skipped] }));
      if (chosen.length) {
        setBusy(kind === "neon"
          ? `Adding neon streaks to ${chosen.length} shot${chosen.length > 1 ? "s" : ""} with AI… usually 2–5 minutes. You can switch apps; it carries on when you're back.`
          : `Animating ${chosen.length} photo${chosen.length > 1 ? "s" : ""} with AI… about 1–2 minutes. You can switch apps; it carries on when you're back.`);
        let paused: unknown = null;
        await Promise.all(chosen.map(async (clip) => {
          try {
            let ticket = jobRef.current?.tickets[clip.id];
            if (!ticket) {
              const issued = kind === "neon"
                ? await api<Ticket>("neon", { clip, reel: job.reel, enhanceAfter: timeline.enhanceAfter })
                : await api<Ticket>("animate", { asset: clip.asset, reel: job.reel });
              setCosts(issued.costs);
              ticket = { id: issued.id, signature: issued.signature };
              const saved = ticket;
              patchJob((current) => ({ ...current, tickets: { ...current.tickets, [clip.id]: saved } }));
            }
            const media = await waitForAnimation(ticket, kind === "neon" ? 10 : 6);
            const length = await readDuration(media.url);
            const made = kind === "neon"
              ? neonClip(clip, media.asset, length)
              : setClipDuration({ ...generatedClip(clip, media.asset, length), transition: clip.transition, punch: clip.punch }, clip.length);
            urlsRef.current = { ...urlsRef.current, [media.asset]: media.url };
            setUrls((all) => ({ ...all, [media.asset]: media.url }));
            const updated = patchJob((current) => {
              const { [clip.id]: done, ...tickets } = current.tickets;
              void done;
              return {
                ...current, tickets, handled: [...current.handled, clip.id],
                timeline: { ...current.timeline!, clips: current.timeline!.clips.map((item) => item.id === clip.id ? made : item) },
              };
            });
            if (updated?.timeline) { const shown = updated.timeline; change(() => shown, kind === "neon"); }
          } catch (reason) {
            if (retryable(reason)) { paused = reason; return; }
            const why = reason instanceof Error ? reason.message : "unknown error";
            patchJob((current) => {
              const { [clip.id]: failed, ...tickets } = current.tickets;
              void failed;
              return {
                ...current, tickets, handled: [...current.handled, clip.id],
                problems: [...current.problems, kind === "neon"
                  ? `“${clip.name}” kept its original look: ${why}`
                  : `“${clip.name}” wasn't animated, so the still photo was kept: ${why}`],
              };
            });
          }
        }));
        if (paused) throw paused;
      }
    }
    patchJob((current) => ({ ...current, stage: next, handled: [] }));
  }

  function animateStep(job: Job) {
    return falStep(job, job.plan!.animate, "animate", "neon");
  }

  function neonStep(job: Job) {
    return falStep(job, job.timeline!.effects.neon ? job.plan!.neon : [], "neon", "render");
  }

  async function render(timeline: Project, label: string, reel: string, title: string) {
    const overlays = await makeOverlays(timeline);
    const result = await api<ReelExport>("render", { project: timeline, previous: previousSongs, overlays });
    const now = timestamp();
    setVersions((all) => [{
      // Numbering is per reel, so a new reel starts again at V1.
      id: crypto.randomUUID(), n: Math.max(0, ...all.filter((item) => item.reel === reel).map((item) => item.n)) + 1,
      at: now, label, asset: result.asset, url: result.url, signedAt: now, seconds: totalSeconds(timeline), project: timeline,
      reel, title, thumbnail: result.thumbnail ?? null,
    }, ...all].slice(0, MAX_VERSIONS));
    setExported(result);
    setLastRendered({ ...result, seconds: totalSeconds(timeline) });
    setDockDismissed(false);
    setPreviewExport(true);
    setPreviousSongs(result.suggestions.map((song) => song.style));
    setShareFile(null);
    setDriveLink("");
    setNote("Silent MP4 ready. Add your chosen track in Instagram or Edits.");
  }

  /** Signed links last an hour; get a new one for an older version before playing it. */
  async function freshVersion(version: Version) {
    if (timestamp() - version.signedAt < URL_LIFETIME_MS) return version;
    const { url } = await api<{ url: string }>("sign", { asset: version.asset });
    const updated = { ...version, url, signedAt: timestamp() };
    setVersions((all) => all.map((item) => item.id === version.id ? updated : item));
    return updated;
  }

  async function playVersion(id: string) {
    const version = versions.find((item) => item.id === id);
    if (!version) return;
    const ready = await freshVersion(version);
    setLastRendered({ asset: ready.asset, url: ready.url, seconds: ready.seconds });
    setPreviewExport(true);
    setDockDismissed(false);
    previewFrame.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function compareVersion(id: string) {
    const [latest, previous] = versions;
    const other = id === latest.id ? previous : versions.find((item) => item.id === id);
    if (!other) return;
    const [left, right] = await Promise.all([freshVersion(other), freshVersion(latest)]);
    setCompare([left.id, right.id]);
  }

  async function restoreVersion(id: string) {
    const version = versions.find((item) => item.id === id);
    if (!version) return;
    const ready = await freshVersion(version);
    change(() => version.project, true);
    // Exporting after a restore carries on that reel's numbering.
    if (version.reel && /^[\da-f-]{36}$/i.test(version.reel)) { setReelId(version.reel); setReelName(version.title ?? ""); }
    setExported({ asset: ready.asset, url: ready.url, suggestions: exported?.suggestions ?? suggestions });
    setLastRendered({ asset: ready.asset, url: ready.url, seconds: ready.seconds });
    setNote(`Restored ${versionName(version)} to the timeline. Undo brings back what you had before.`);
  }

  /** Deletes versions and their videos from storage. */
  async function deleteVersions(ids: string[]) {
    const gone = versions.filter((item) => ids.includes(item.id));
    if (!gone.length) return;
    await api("delete", { assets: gone.map((item) => item.asset) });
    const assets = new Set(gone.map((item) => item.asset));
    setVersions((all) => all.filter((item) => !ids.includes(item.id)));
    if (compare?.some((id) => ids.includes(id))) setCompare(null);
    if (lastRendered && assets.has(lastRendered.asset)) { setLastRendered(null); setPreviewExport(false); }
    if (exported && assets.has(exported.asset)) { setExported(null); setShareFile(null); setDriveLink(""); }
    setNote(gone.length > 1 ? `Deleted ${gone.length} versions.` : `Deleted ${versionName(gone[0])}.`);
  }

  async function prepareShare() {
    if (!exported) return;
    const response = await fetch(exported.url);
    if (!response.ok) throw new Error(`The rendered MP4 couldn't be downloaded (HTTP ${response.status}; links expire after an hour). Fix: tap Export again.`);
    const file = new File([await response.blob()], "QTM-reel.mp4", { type: "video/mp4" });
    if (!navigator.canShare?.({ files: [file] })) {
      setNote("File sharing is unavailable in this browser. Download the MP4 and open it in Instagram or Edits.");
      return;
    }
    setShareFile(file);
  }

  const locked = !loaded || Boolean(busy || animation || jobStage);
  const working = Boolean(busy || animation || jobStage);
  const steps = jobStage ? (["gather", "plan", "animate", "neon", "render"] as const).filter((stage) => jobStage.drive || stage !== "gather") : [];
  const stepIndex = jobStage ? Math.min(steps.length - 1, Math.max(0, (steps as readonly string[]).indexOf(jobStage.stage === "finish" ? "render" : jobStage.stage))) : 0;
  const stepText = jobStage ? `Step ${stepIndex + 1} of ${steps.length}: ${JOB_STEPS[steps[stepIndex]]}` : "";
  const barFraction = progress ? progress.fraction : jobStage ? (stepIndex + 0.5) / steps.length : null;
  const canDock = Boolean(lastRendered && previewScrolledPast);
  // Changing a reel needs one on the timeline; with an empty timeline, or a Drive folder picked, the box makes a new reel.
  const editing = versions.length > 0 && project.clips.length > 0 && !driveSource && jobStage?.kind !== "create";
  // The floating preview would cover the side-by-side comparison.
  const docked = canDock && !dockDismissed && !compare;
  const showingExport = Boolean(lastRendered && previewExport && !docked);
  const download = exported ? new URL(exported.url) : null;
  download?.searchParams.set("download", "QTM-reel.mp4");
  let preview: ReactNode = <div className="grid h-full place-items-center text-center text-zinc-400"><div>
    <Clapperboard className="mx-auto mb-2 size-8" /><span className="text-sm">{selected ? "Opening media…" : "Add photos or clips"}</span>
  </div></div>;
  if (selected && urls[selected.asset]) {
    const enhanced = canEnhance(project, selected);
    const style = { filter: enhanced && project.effects.grade
      ? `brightness(${1.01 + selected.brightness / 100}) contrast(1.06) saturate(1.12)`
      : `brightness(${1 + (enhanced ? selected.brightness / 100 : 0)})` };
    preview = selected.kind === "image" ?
      // eslint-disable-next-line @next/next/no-img-element
      <img src={urls[selected.asset]} alt={selected.name} className="h-full w-full object-cover" style={style} /> :
      <video key={selected.id} ref={video} className="h-full w-full object-cover" crossOrigin="anonymous" src={urls[selected.asset]} preload="metadata"
        style={style} controls playsInline onLoadedMetadata={({ currentTarget }) => {
          currentTarget.currentTime = selected.start;
          currentTarget.playbackRate = playbackRate(selected);
          setPreviewLevel(currentTarget, previewVolume, previewAudio.current);
        }}
        onPlay={({ currentTarget }) => setupPreviewAudio(currentTarget, previewVolume)}
        onPointerUp={({ currentTarget }) => setupPreviewAudio(currentTarget, previewVolume)}
        onTimeUpdate={(event) => {
          if (event.currentTarget.currentTime >= selected.start + sourceSeconds(selected)) {
            event.currentTarget.pause();
            event.currentTarget.currentTime = selected.start;
          }
        }} />;
  }

  return <div className={`space-y-4 pb-8 ${captionFont.variable}`} aria-busy={locked}>
    <header className="space-y-1">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Video Editor</h1>
        <button type="button" role="switch" aria-checked={guide} onClick={() => toggleGuide(!guide)}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-white/15 bg-white/5 py-1 pr-1 pl-3 text-sm text-zinc-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-violet-400">
          Guide
          <span className={`relative h-6 w-10 rounded-full transition ${guide ? "bg-violet-500" : "bg-zinc-600"}`} aria-hidden="true">
            <span className={`absolute top-0.5 size-5 rounded-full bg-white transition-all ${guide ? "left-[18px]" : "left-0.5"}`} />
          </span>
        </button>
      </div>
      <p className="text-sm text-zinc-400">Import your media and tap Create AI reel. New here? Switch on the guide.</p>
      {costs && <p className="text-xs tabular-nums text-zinc-400" aria-label="AI spend">
        This reel <span className="font-medium text-white">{formatUsd(costs.reel)}</span> of {formatUsd(REEL_BUDGET_USD)}
        <span className="mx-1.5">·</span>This month <span className="font-medium text-white">{formatUsd(costs.month)}</span>
      </p>}
    </header>
    {guide && <EditorGuide onClose={() => toggleGuide(false)} />}
    {working && !statusInView && !error && <button type="button" aria-label="AI progress, tap to see details"
      className="fixed inset-x-3 top-[max(0.5rem,env(safe-area-inset-top))] z-40 mx-auto block max-w-lg rounded-xl border border-violet-400/30 bg-[#15151b]/95 px-3 py-2 text-left text-sm text-zinc-100 shadow-2xl shadow-black/60 backdrop-blur"
      onClick={() => statusBox.current?.scrollIntoView({ behavior: "smooth", block: "center" })}>
      <span className="flex items-center gap-2">
        <LoaderCircle className="size-4 shrink-0 animate-spin text-violet-300" />
        <span className="min-w-0 truncate">{busy || (animation && "Animating the photo with fal.ai…") || "Working…"}</span>
      </span>
      {stepText && <span className="mt-0.5 block text-xs text-zinc-400">{stepText}</span>}
      {barFraction !== null && <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-white/10">
        <span className="block h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-500 transition-[width] duration-500" style={{ width: `${Math.max(3, barFraction * 100)}%` }} />
      </span>}
    </button>}
    {(working || note || error) && <div ref={statusBox} role={error ? "alert" : "status"}
      className={`rounded-lg border px-3 py-2 text-sm ${error ? "border-red-400/40 text-red-200" : "border-white/10 text-zinc-200"}`}>
      <div className="flex items-center gap-2">
        {working && <LoaderCircle className="size-4 shrink-0 animate-spin" />}
        <span className="min-w-0">{error || busy || (animation && "Animating the photo with fal.ai…") || (jobStage && "Working…") || note}</span>
      </div>
      {stepText && !error && <p className="mt-1 text-xs text-zinc-400">{stepText} · You can switch apps; it carries on when you&apos;re back.</p>}
      {progress && !error && <div className="mt-2">
        <div className="h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Compression progress"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.fraction * 100)}>
          <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-500 transition-[width] duration-500" style={{ width: `${Math.max(2, progress.fraction * 100)}%` }} />
        </div>
        <p className="mt-1 flex justify-between text-xs tabular-nums text-zinc-400">
          <span>{Math.round(progress.fraction * 100)}%</span>
          <span>{progress.remaining === null ? "Estimating time…" : `About ${formatRemaining(progress.remaining)} left`}</span>
        </p>
      </div>}
    </div>}
    {report && <section role="status" className="space-y-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3 text-sm sm:p-4" aria-label="Reel generated">
      <div className="flex items-start justify-between gap-2">
        <p className="flex items-center gap-2 font-medium text-emerald-100">
          <CircleCheck className="size-4 shrink-0" />
          Your reel is ready · {formatTime(report.seconds)}{report.cost !== null && ` · cost ${formatUsd(report.cost)}`}
        </p>
        <button type="button" className="-m-2 grid size-11 shrink-0 place-items-center text-zinc-300 hover:text-white" aria-label="Dismiss" onClick={() => setReport(null)}>
          <X className="size-4" />
        </button>
      </div>
      {report.note && <p className="text-zinc-200">{report.note}</p>}
      {report.removed.length > 0 && <div>
        <p className="text-zinc-200">Left out {report.removed.length} clip{report.removed.length > 1 ? "s" : ""}:</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-zinc-300">
          {report.removed.map((item, index) => <li key={index}><span className="break-all text-white">{item.name}</span> — {item.reason}</li>)}
        </ul>
        <p className="mt-1 text-xs text-zinc-400">Tap Undo to bring them back.</p>
      </div>}
      {report.skipped.map((text) => <p key={text} className="text-amber-200">{text}</p>)}
    </section>}
    <div className="grid gap-4 xl:grid-cols-[minmax(19rem,0.8fr)_minmax(0,1.2fr)]">
      <section className={`${panel} p-3 sm:p-4`} aria-label="Video preview">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-medium">{showingExport ? (exported ? "Reel preview" : "Previous render") : "Clip preview"}</h2>
          <span className="text-xs tabular-nums text-zinc-400">9:16 · {formatTime((showingExport ? lastRendered?.seconds : undefined) ?? duration)}</span>
        </div>
        <div ref={previewFrame} className="relative mx-auto aspect-[9/16] w-full max-w-[11rem] rounded-lg bg-[#08090b] sm:max-w-[17rem]">
          {!showingExport && <div className="h-full overflow-hidden rounded-lg">{preview}</div>}
          {lastRendered && (showingExport || docked) && <div aria-label={docked ? "Floating reel preview" : undefined}
            className={docked
              ? "fixed right-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 w-[min(9rem,37vw)] overflow-hidden rounded-lg border border-white/20 bg-[#15151b] shadow-2xl sm:right-6 sm:w-44"
              : "absolute inset-0 overflow-hidden rounded-lg"}>
            {docked && <div className="flex items-center justify-between gap-1 pl-2">
              <span className="text-xs font-medium">{exported ? "Reel preview" : "Previous render"}</span>
              <button type="button" className="grid min-h-11 w-11 shrink-0 place-items-center text-zinc-300 hover:text-white focus-visible:outline-2 focus-visible:outline-violet-400"
                aria-label="Minimize reel preview" onClick={() => {
                renderedVideo.current?.pause();
                setDockDismissed(true);
              }}><X className="size-4" /></button>
            </div>}
            <video key={lastRendered.asset} ref={renderedVideo} className={docked ? "aspect-[9/16] max-h-[45dvh] w-full bg-black object-contain" : "h-full w-full"}
              src={lastRendered.url} controls playsInline preload="metadata" />
          </div>}
          {canDock && dockDismissed && <button type="button" className={`${button} fixed right-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 bg-[#15151b] shadow-lg sm:right-6`}
            onClick={() => setDockDismissed(false)}><Clapperboard className="size-4" /> Reel preview</button>}
        </div>
        <div className="mt-4 flex flex-wrap justify-center gap-2" data-guide="media">
          <input ref={fileInput} type="file" accept="image/*,video/*" multiple hidden onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (files.length) void run("Preparing upload…", () => upload(files));
          }} />
          <button className={button} disabled={locked || project.clips.length >= MAX_CLIPS} onClick={() => fileInput.current?.click()}><ImagePlus className="size-4" /> Phone files</button>
          {driveConnected
            ? <button className={button} disabled={locked} aria-expanded={Boolean(drive)} onClick={() => drive ? setDrive(null) : void run("Opening Drive…", () => browse([]))}><FolderOpen className="size-4" /> Google Drive</button>
            : <Link className={button} href="/admin/settings/google-drive"><FolderOpen className="size-4" /> Connect Drive</Link>}
        </div>
        <p className="mt-2 text-center text-xs text-zinc-500">Videos over 50 MB, from your phone or Drive, are compressed on this device before upload.</p>
        {drive && <div ref={drivePanel} className="mt-3 scroll-mt-4 space-y-1 rounded-lg border border-white/10 p-2" aria-label="Google Drive files">
          <div className="flex items-center justify-between gap-2 px-1 text-sm">
            <span className="truncate">{folderTrail.at(-1)?.name ?? "QTM Drive media"}</span>
            {folderTrail.length > 0 && <button className={button} disabled={locked} onClick={() => void run("Opening folder…", () => browse(folderTrail.slice(0, -1)))}>Back</button>}
            <button className={button} onClick={() => setDrive(null)}>Close</button>
          </div>
          {folderTrail.length > 0 && <button type="button" disabled={locked}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 px-3 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
            onClick={() => {
              const folder = folderTrail.at(-1)!;
              setDriveSource({ id: folder.id, name: folder.name });
              setDrive(null);
              setNote(`The next AI reel will use the Drive folder “${folder.name}”. Describe the reel, then tap Create AI reel.`);
              document.querySelector("[data-guide=create]")?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}><Sparkles className="size-4" /> Make an AI reel from this folder</button>}
          <ul className="grid max-h-80 grid-cols-3 gap-1.5 overflow-y-auto p-0.5 sm:max-h-96 sm:gap-2">
            {drive.files.map((file) => {
              const folder = file.mimeType.endsWith(".folder");
              const kind = file.mimeType.startsWith("video/") ? "video" : "image";
              const mediaType = folder ? "Folder" : kind === "video" ? "Video" : "Photo";
              const tooLarge = Number(file.size) > MAX_FILE_BYTES;
              return <li key={file.id} className="min-w-0">
                <button className="block h-full w-full min-w-0 overflow-hidden rounded-lg border border-white/15 bg-white/5 text-left text-white transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-violet-400 disabled:opacity-50"
                  aria-label={`${mediaType}: ${file.name}${tooLarge ? " · over 50 MB" : ""}`} title={file.name}
                  disabled={locked || (!folder && project.clips.length >= MAX_CLIPS)}
                  onClick={() => void run("Opening Drive media…", async () => {
                    if (folder) return browse([...folderTrail, file]);
                    if (tooLarge && kind === "video") {
                      const message = await importLargeDriveVideo(file);
                      setNote(message);
                      return;
                    }
                    if (tooLarge) {
                      throw new Error(`“${file.name}” is ${megabytes(Number(file.size))}, over the 50 MB limit for Drive photos. Fix: download it to your phone from the Drive app, then add it with Phone files.`);
                    }
                    const imported = await api<Asset & { name: string; kind: Clip["kind"] }>("drive-import", { id: file.id });
                    await addMedia(imported, imported.name, imported.kind);
                  })}>
                  <span className="relative block aspect-square overflow-hidden bg-white/5" aria-hidden="true">
                    {folder
                      ? <span className="grid h-full place-items-center text-zinc-400"><FolderOpen className="size-7" /></span>
                      : <DriveThumbnail fileId={file.id} name={file.name} kind={kind} decorative />}
                    {kind === "video" && <span className="absolute right-1 bottom-1 grid size-6 place-items-center rounded bg-black/75"><Clapperboard className="size-3.5" /></span>}
                    {!folder && tooLarge && <span className={`absolute inset-x-1 top-1 rounded px-1 py-0.5 text-center text-[10px] font-semibold text-black ${kind === "video" ? "bg-sky-400/90" : "bg-amber-500/90"}`}>
                      {kind === "video" ? `${megabytes(Number(file.size))} · will compress` : "Over 50 MB"}</span>}
                  </span>
                  <span className="block truncate px-1.5 py-1.5 text-xs sm:px-2" aria-hidden="true">{file.name}</span>
                </button>
              </li>;
            })}
          </ul>
          {!drive.files.length && <p className="p-2 text-sm text-zinc-400">This folder has no photos or videos.</p>}
          {drive.nextPageToken && <button className={button} disabled={locked} onClick={() => void run("Loading more files…", () => browse(folderTrail, drive.nextPageToken))}>Load more</button>}
        </div>}
      </section>

      <div className="min-w-0 space-y-4">
        <section className={`${panel} space-y-3 p-3 sm:p-4`} aria-label="Timeline" data-guide="timeline">
          <header className="flex items-center justify-between gap-2">
            <h2 className="font-medium">Timeline</h2>
            <div className="flex items-center gap-2">
              <span className="text-xs tabular-nums text-zinc-400">{project.clips.length} / {MAX_CLIPS} · {formatTime(duration)}</span>
              <button type="button" className={button} disabled={locked || !historySize} onClick={undo} title="Undo (Ctrl/⌘ Z)">
                <Undo2 className="size-4" /> Undo
              </button>
            </div>
          </header>
          {project.clips.length ? <>
            <DndContext id="qtm-reel-timeline" sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={project.clips.map((clip) => clip.id)} strategy={horizontalListSortingStrategy}>
                <div className="flex snap-x gap-2 overflow-x-auto pb-2" aria-label="Clips">
                  {project.clips.map((clip, index) => <TimelineClip key={clip.id} clip={clip} index={index} url={urls[clip.asset]}
                    selected={selected.id === clip.id} disabled={locked}
                    onSelect={() => { setSelectedId(clip.id); setPreviewExport(false); }} />)}
                </div>
              </SortableContext>
            </DndContext>
          </> : <p className="rounded-lg border border-dashed border-white/15 p-3 text-sm text-zinc-400">Choose media to start your timeline.</p>}
          {selected && <div className="space-y-3 border-t border-white/10 pt-3" data-guide="clip">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="min-w-0 break-all text-sm font-medium">{selected.name}</h3>
              <div className="flex gap-2">
                <button className={button} disabled={locked || selectedIndex === 0} title="Move earlier" aria-label="Move earlier" onClick={() => reorder(selectedIndex, selectedIndex - 1)}><ArrowLeft className="size-4" /></button>
                <button className={button} disabled={locked || selectedIndex === project.clips.length - 1} title="Move later" aria-label="Move later" onClick={() => reorder(selectedIndex, selectedIndex + 1)}><ArrowRight className="size-4" /></button>
                <button className={button} disabled={locked} title="Remove clip" aria-label="Remove clip" onClick={() => change((current) => ({ ...current, clips: current.clips.filter((clip) => clip.id !== selected.id) }))}><Trash2 className="size-4" /></button>
              </div>
            </div>
          </div>}
        </section>

        <section className={`${panel} space-y-3 p-3 sm:p-4`} aria-label="Create with AI" data-guide="create">
          <div className="flex items-center gap-2"><Sparkles className="size-4 text-violet-300" /><h2 className="font-medium">{editing ? "Change your reel" : "Describe your reel"}</h2></div>
          {working && <p className="flex items-center gap-2 rounded-lg border border-violet-400/30 bg-violet-500/10 px-3 py-2 text-sm text-violet-100" role="status">
            <LoaderCircle className="size-4 shrink-0 animate-spin" /><span className="min-w-0">{stepText || busy || "Working…"}. The prompt is locked until it&apos;s done.</span>
          </p>}
          {driveSource && !editing ? <div className="rounded-lg border border-white/15 bg-black/25 focus-within:border-violet-400/60">
            <div className="flex items-center gap-1 px-2 pt-2">
              <span className="inline-flex min-h-9 min-w-0 items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/15 pr-1 pl-2.5 text-sm text-sky-100" aria-label="Selected Drive folder">
                <FolderOpen className="size-4 shrink-0 text-sky-300" /><span className="truncate">Drive: <strong>{driveSource.name}</strong></span>
                <button type="button" className="grid size-8 shrink-0 place-items-center rounded-full hover:bg-white/10 disabled:opacity-40" disabled={locked}
                  aria-label="Don't use this Drive folder" onClick={() => setDriveSource(null)}><X className="size-4" /></button>
              </span>
            </div>
            <p className="px-3 pt-1 text-xs text-zinc-400">The AI picks the best {project.clips.length ? "files, up to 15, and replaces the timeline (Undo brings it back)" : "files, up to 15"}.</p>
            <textarea className="min-h-24 w-full resize-y bg-transparent px-3 py-2 disabled:cursor-not-allowed disabled:opacity-50 text-base text-white outline-none placeholder:text-zinc-500" aria-label="Prompt" maxLength={600} value={command} disabled={locked}
              onChange={(event) => setCommand(event.target.value)} placeholder="Describe the reel you want (optional), or tap an example below" />
          </div>
          : <textarea className={input + " min-h-28 resize-y py-2 disabled:cursor-not-allowed disabled:opacity-50"} aria-label="Prompt" maxLength={600} value={command} disabled={locked}
            onChange={(event) => setCommand(event.target.value)}
            placeholder={editing ? "Describe what to change, or tap an example below" : "Describe the reel you want, or tap an example below"} />}
          {driveConnected && !driveSource && <div className="space-y-2 rounded-xl border border-sky-400/20 bg-sky-500/5 p-2.5" aria-label="Media from Google Drive" data-guide="drive-folder">
            {!folderPicker
              ? <>
                <button type="button" className={`${button} w-full`} disabled={locked}
                  onClick={() => void run("Opening Drive…", () => openFolder([]))}><FolderOpen className="size-4 text-sky-300" /> {editing ? "New reel from a Drive folder" : "Use a Drive folder"}</button>
                <p className="text-xs text-zinc-400">{editing
                  ? "Pick a job folder and the AI makes a fresh reel from its best files (Undo brings this one back)."
                  : project.clips.length ? "Or pick a job folder and the AI chooses the best files from it." : "Pick a job folder, or name it in your prompt like “use the Golf GTI folder”."}</p>
              </>
              : <div className="space-y-2">
                <div className="flex items-center gap-1">
                  <button type="button" className={button} disabled={locked} aria-label={folderPicker.trail.length ? "Back" : "Close"}
                    onClick={() => folderPicker.trail.length ? void run("Opening Drive…", () => openFolder(folderPicker.trail.slice(0, -1))) : setFolderPicker(null)}>
                    {folderPicker.trail.length ? <ArrowLeft className="size-4" /> : <X className="size-4" />}</button>
                  <p className="min-w-0 flex-1 truncate px-1 text-sm font-medium">{folderPicker.trail.at(-1)?.name.trim() ?? "Google Drive"}</p>
                </div>
                {folderPicker.trail.length > 0 && <button type="button" disabled={locked}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-3 text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
                  onClick={() => {
                    const folder = folderPicker.trail.at(-1)!;
                    setDriveSource({ id: folder.id, name: folder.name.trim() });
                    setFolderPicker(null);
                  }}><Check className="size-4" /> Use this folder{folderPicker.files ? ` (${folderPicker.files}${folderPicker.next ? "+" : ""} files)` : ""}</button>}
                {folderPicker.folders.length
                  ? <ul className="max-h-72 space-y-1 overflow-y-auto">
                    {folderPicker.folders.map((folder) => <li key={folder.id}>
                      <button type="button" disabled={locked} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-white/10 disabled:opacity-40"
                        onClick={() => void run("Opening Drive…", () => openFolder([...folderPicker.trail, folder]))}>
                        <FolderOpen className="size-4 shrink-0 text-sky-300" /><span className="min-w-0 flex-1 truncate">{folder.name.trim()}</span><ChevronRight className="size-4 shrink-0 text-zinc-500" />
                      </button>
                    </li>)}
                  </ul>
                  : !folderPicker.trail.length && <p className="text-xs text-zinc-400">No folders found in Drive.</p>}
                {folderPicker.next && <button type="button" className={`${button} w-full`} disabled={locked}
                  onClick={() => void run("Opening Drive…", () => openFolder(folderPicker.trail, folderPicker))}>Show more</button>}
              </div>}
          </div>}
          <div className="space-y-2" aria-label="Example prompts">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">{editing ? "Try a change" : "Try one of these"}</p>
              <button type="button" disabled={locked} aria-label="Show other example prompts"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-sm text-violet-200 hover:bg-white/5 hover:text-white disabled:opacity-40"
                onClick={() => setShownExamples(() => {
                  const pool = editing ? CHANGE_EXAMPLES : EXAMPLES;
                  const showing = new Set(shownExamples.map((index) => index % pool.length));
                  const fresh = [...pool.keys()].filter((index) => !showing.has(index)).sort(() => Math.random() - 0.5);
                  return fresh.slice(0, 3);
                })}><Shuffle className="size-4" /> Shuffle</button>
            </div>
            {shownExamples.map((index) => {
              const pool = editing ? CHANGE_EXAMPLES : EXAMPLES;
              const example = pool[index % pool.length];
              return <button key={example} type="button" disabled={locked}
                className={`block w-full rounded-xl border px-3 py-2.5 text-left text-sm leading-snug transition disabled:opacity-40 ${command === example ? "border-violet-400 bg-violet-500/20 text-white" : "border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"}`}
                onClick={() => setCommand(example)}>{example}</button>;
            })}
          </div>
          <div className="space-y-1.5" role="radiogroup" aria-label="Reel length">
            <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">Length</p>
            <div className="grid grid-cols-5 gap-1.5">
              {LENGTHS.map((seconds) => <button key={seconds ?? "auto"} type="button" role="radio" aria-checked={reelLength === seconds} disabled={locked}
                className={`min-h-11 rounded-lg border text-sm font-medium transition disabled:opacity-40 ${reelLength === seconds ? "border-violet-400 bg-violet-500/25 text-white" : "border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10"}`}
                onClick={() => setReelLength(seconds)}>{seconds ? `${seconds}s` : "Auto"}</button>)}
            </div>
            <p className="text-xs text-zinc-500">{reelLength
              ? `The whole video lands within about 2 seconds of ${reelLength}s, logo included.`
              : editing ? "Auto keeps the current length unless your prompt asks for another." : "Auto lets the AI choose, usually 15 to 35 seconds."}</p>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input className="size-4 accent-violet-400" type="checkbox" checked={project.logo} disabled={locked}
            onChange={(event) => change((current) => ({ ...current, logo: event.target.checked }))} /> QTM logo at the end</label>
          <div className="grid gap-2">
            <button type="button" disabled={locked || !(project.clips.length || (driveConnected && (driveSource || command.trim())))}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 px-5 text-base font-semibold text-white shadow-lg shadow-violet-900/40 transition hover:from-violet-500 hover:to-fuchsia-500 disabled:opacity-50"
              onClick={() => {
                const prompt = command.trim();
                if (editing) {
                  if (!prompt) { setError("Type what you'd like to change first. Fix: describe the change, or tap Start over to make a new reel."); return; }
                  void startJob("revise", prompt, null);
                } else {
                  void startJob("create", prompt, driveSource);
                }
              }}>
              {creatingReel ? <LoaderCircle className="size-5 animate-spin" /> : <Sparkles className="size-5" />}
              {creatingReel ? "Creating your reel…" : editing ? "Apply changes" : "Create AI reel"}
            </button>
            {editing && <button type="button" className={button} disabled={locked || !project.clips.length}
              onClick={() => void startJob("create", command.trim(), null)}><Sparkles className="size-4" /> Start over with this prompt</button>}
          </div>
          <p className="text-xs text-zinc-500">
            {project.clips.length || driveSource ? "The AI picks the order, pacing, cuts, captions and effects. Before shots always stay original." : driveConnected ? "Add photos and clips, or use a Drive folder." : "Add your photos and clips first."}
            {" "}Neon streaks cost about {formatUsd(neonCost({ kind: "image", length: 3, speed: "normal", sourceLength: 3 }))} per shot{animationEnabled ? "" : " (needs fal.ai set up)"}. Every reel stays under {formatUsd(REEL_BUDGET_USD)}.
          </p>
        </section>
      </div>
    </div>

    <section className={`${panel} space-y-3 p-3 sm:p-4`} aria-label="Export reel" data-guide="export">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-medium">Export reel</h2><span className="text-xs text-zinc-400">Silent MP4 · 720 × 1280 · up to 60 seconds</span>
      </div>
      {overRenderLimit && <p className="text-sm text-amber-200">Trim the timeline to 60 seconds or less.</p>}
      <div className="grid gap-2">
        <button className={`${wide} bg-violet-600 hover:bg-violet-500`} disabled={locked || !project.clips.length || overRenderLimit}
          onClick={() => void run("Exporting your reel… Keep this tab open.", async () => { await exportReel(project, "Your edits"); })}><Clapperboard className="size-5" /> {exported ? "Export again" : "Export"}</button>
        {exported && <>
          {!showingExport && !docked && <button className={`${wide} bg-zinc-700 hover:bg-zinc-600`} onClick={() => {
            setPreviewExport(true);
            setDockDismissed(false);
          }}><Play className="size-5" /> Preview video</button>}
          <a className={`${wide} bg-emerald-600 hover:bg-emerald-500`} href={download?.toString()}><Download className="size-5" /> Download</a>
          <button className={`${wide} bg-gradient-to-r from-pink-600 to-orange-500 hover:from-pink-500 hover:to-orange-400`} disabled={locked} onClick={() => {
            if (!shareFile) return void run("Preparing file to share…", prepareShare);
            void navigator.share({ files: [shareFile] }).catch((reason) => {
              if (reason?.name !== "AbortError") setError(`The share menu failed (${reason?.name ?? "unknown"}). Fix: tap Download, then open the video from Photos in Instagram or Edits.`);
            });
          }}><Share2 className="size-5" /> {shareFile ? "Open share menu" : "Share to Instagram / apps"}</button>
          {driveConnected && <button className={`${wide} bg-sky-600 hover:bg-sky-500`} disabled={locked || Boolean(driveLink)} onClick={() => void run("Saving to Drive…", async () => {
            const data = await api<{ id: string; webViewLink?: string }>("drive-save", { asset: exported.asset });
            setDriveLink(data.webViewLink ?? `https://drive.google.com/open?id=${encodeURIComponent(data.id)}`);
            setNote("Saved to My Drive.");
          })}><Upload className="size-5" /> {driveLink ? "Saved to Drive" : "Save to Drive"}</button>}
          {driveLink && <a className={`${wide} border border-sky-400/50 text-sky-200 hover:bg-sky-500/10`} href={driveLink} target="_blank" rel="noreferrer"><FolderOpen className="size-5" /> Open in Drive</a>}
        </>}
      </div>
    </section>

    {versions.length > 0 && <VersionsPanel disabled={locked} current={lastRendered?.asset ? versions.find((item) => item.asset === lastRendered.asset)?.id ?? null : null}
      versions={versions.map((item) => ({ id: item.id, reel: item.reel ?? "", name: versionName(item), at: item.at, label: item.label, url: item.url,
        seconds: item.seconds, clips: item.project.clips.length, thumbnail: item.thumbnail ?? null }))}
      onRename={(id) => {
        const version = versions.find((item) => item.id === id);
        if (!version) return;
        const title = window.prompt("Name this reel (for example the car):", version.title ?? "")?.trim().slice(0, 80);
        if (title === undefined) return;
        // Renames every version of that reel, and the reel being edited if it's the same one.
        setVersions((all) => all.map((item) => (item.reel ?? "") === (version.reel ?? "") ? { ...item, title } : item));
        if (version.reel === reelId) setReelName(title);
      }}
      compare={compare} onCloseCompare={() => setCompare(null)}
      onPlay={(id) => void run("Opening version…", () => playVersion(id))}
      onCompare={(id) => void run("Opening versions…", () => compareVersion(id))}
      onRestore={(id) => void run("Restoring version…", () => restoreVersion(id))}
      onDelete={(ids) => void run(ids.length > 1 ? "Deleting versions…" : "Deleting version…", () => deleteVersions(ids))} />}


  </div>;
}
