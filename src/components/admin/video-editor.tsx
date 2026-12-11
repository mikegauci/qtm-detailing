"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import {
  ArrowLeft, ArrowRight, CircleCheck, Clapperboard, Download, FolderOpen, GripHorizontal, ImageIcon, ImagePlus,
  LoaderCircle, Music2, Play, Share2, Sparkles, Trash2, Undo2, Upload, Video, X,
} from "lucide-react";
import {
  ANIMATION_COST_USD, EFFECTS, EFFECT_LABELS, ENHANCING_EFFECTS, MAX_BLUR_BOXES, MAX_CLIPS, MAX_FILE_BYTES, MIN_CLIP_SECONDS,
  REEL_BUDGET_USD, canEnhance, clipDefaults, clipDurationLimit, emptyProject, exceedsReelLimit, formatTime, formatUsd,
  markPlatesReviewed, plateWindow, platesReviewed, projectSchema, setClipDuration, setClipSpeed, sourceSeconds, totalSeconds,
  type BlurBox, type Clip, type CostSummary, type Project, type Removed, type Role, type Suggestion,
} from "@/lib/video/project";
import { DriveThumbnail } from "@/components/admin/drive-thumbnail";
import { useSortableRow } from "@/components/admin/sortable-row";
import { EffectCard, EffectStyles } from "@/components/admin/effect-preview";
import { EditorGuide } from "@/components/admin/editor-guide";
import { VersionsPanel } from "@/components/admin/versions-panel";
import { PlateReview, groupPlates, type PlateDecision, type PlateReviewItem } from "@/components/admin/plate-review";

const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 text-sm font-medium text-white transition hover:bg-white/10 active:scale-[.98] disabled:pointer-events-none disabled:opacity-40";
const input = "min-h-11 w-full rounded-lg border border-white/15 bg-black/25 px-3 text-base text-white placeholder:text-zinc-500";
const panel = "min-w-0 rounded-xl border border-white/10 bg-[#15151b]";

type Asset = { asset: string; url: string };
type DriveFile = { id: string; name: string; mimeType: string; size?: string };
type DrivePage = { files: DriveFile[]; nextPageToken?: string };
type Plan = { project: Project; note: string; removed: Removed[]; animate: string[]; costs: CostSummary | null };
type ReelExport = Asset & { suggestions: Suggestion[] };
/** One exported version of the reel, kept so revisions can be compared and restored. */
type Version = { id: string; n: number; at: number; label: string; asset: string; url: string; signedAt: number; seconds: number; project: Project };
const MAX_VERSIONS = 12;
const URL_LIFETIME_MS = 50 * 60_000;
type Ticket = { id: string; signature: string; costs: CostSummary };
type Animation = { id: string; signature: string; clip: Clip };
type Report = { seconds: number; note: string; removed: Removed[]; skipped: string[]; cost: number | null; plates: number };
type PlateFrame = { t: number | null; jpeg: string; width: number; height: number };
type PlateResponse = { boxes: BlurBox[]; costs: CostSummary };
type Review = { items: PlateReviewItem[]; message: string; resolve: (decision: PlateDecision) => void };
type Frame = { id: string; at: number | null; jpeg: string };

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

/** Larger frames across the part of each shot that is used, for number-plate detection. */
async function plateFrames(clip: Clip, url: string | undefined): Promise<PlateFrame[]> {
  if (!url) return [];
  const source = clip.kind === "image" ? new Image() : document.createElement("video");
  source.crossOrigin = "anonymous";
  const frames: PlateFrame[] = [];
  try {
    if (source instanceof HTMLVideoElement) {
      source.preload = "auto";
      source.muted = true;
    }
    await loadMedia(source, url);
    if (source instanceof HTMLImageElement) {
      const shot = snapshotSized(source, 1024, 0.72);
      return shot ? [{ t: null, ...shot }] : [];
    }
    // Check a little more footage than the shot uses, so later AI edits rarely need another check.
    const range = plateWindow(clip);
    const span = Math.max(0.1, range.to - range.from - 0.05);
    const count = Math.min(12, Math.max(2, Math.ceil(span / 0.5) + 1));
    for (let index = 0; index < count; index++) {
      const t = Math.round((range.from + span * index / (count - 1)) * 100) / 100;
      try {
        await seek(source, t);
        const shot = snapshotSized(source, 768, 0.7);
        if (shot) frames.push({ t, ...shot });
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

async function waitForAnimation(ticket: { id: string; signature: string }) {
  const deadline = Date.now() + 6 * 60_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 4500));
    const result = await api<Asset | { pending: true }>("animation-status", ticket);
    if (!("pending" in result)) return result;
  }
  throw new Error("fal.ai hadn't finished the photo animation after 6 minutes. Fix: try again later, or use Gentle photo zoom.");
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

function Range({ label, min, max, value, suffix, onChange, disabled, bulk }: {
  label: string; min: number; max: number; value: number; suffix: string;
  onChange: (value: number) => void; disabled?: boolean;
  bulk?: { label: string; description: string; apply: () => void };
}) {
  return <div className="min-w-0 rounded-lg bg-black/20 px-3 py-2 text-sm text-zinc-300">
    <label className="block">
      <span className="flex items-center justify-between gap-2">{label}<span className="tabular-nums text-white">{Number(value.toFixed(2))}{suffix}</span></span>
      <input className="mt-1 h-8 w-full accent-violet-400" type="range" min={min} max={Math.max(min, max)}
        step={suffix === "s" ? 0.01 : 1} value={value} onChange={(event) => onChange(event.target.valueAsNumber)} disabled={disabled || max <= min} />
    </label>
    {bulk && <button type="button" className="flex min-h-11 items-center rounded px-1 text-xs font-medium text-violet-200 hover:text-white focus-visible:outline-2 focus-visible:outline-violet-400 disabled:opacity-40"
      aria-label={bulk.description} disabled={disabled} onClick={bulk.apply}>{bulk.label}</button>}
  </div>;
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
  const [previousSongs, setPreviousSongs] = useState<string[]>([]);
  const [exported, setExported] = useState<ReelExport | null>(null);
  const [lastRendered, setLastRendered] = useState<(Asset & { seconds: number }) | null>(null);
  const [previewScrolledPast, setPreviewScrolledPast] = useState(false);
  const [dockDismissed, setDockDismissed] = useState(false);
  const [shareFile, setShareFile] = useState<File | null>(null);
  const [drive, setDrive] = useState<DrivePage | null>(null);
  const [folderTrail, setFolderTrail] = useState<DriveFile[]>([]);
  const [animation, setAnimation] = useState<Animation | null>(null);
  const [previewExport, setPreviewExport] = useState(false);
  const [sharedPreviewVolume, setSharedPreviewVolume] = useState<number | null>(null);
  const [driveLink, setDriveLink] = useState("");
  const [reelId, setReelId] = useState<string>(() => crypto.randomUUID());
  const [costs, setCosts] = useState<CostSummary | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [historySize, setHistorySize] = useState(0);
  const [creatingReel, setCreatingReel] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [compare, setCompare] = useState<[string, string] | null>(null);
  const [progress, setProgress] = useState<{ fraction: number; remaining: number | null } | null>(null);
  // Shown until the owner turns it off; the choice is remembered on this device.
  const guide = useSyncExternalStore(subscribeGuide, () => localStorage.getItem(GUIDE_KEY) !== "off", () => false);
  function toggleGuide(on: boolean) {
    localStorage.setItem(GUIDE_KEY, on ? "on" : "off");
    window.dispatchEvent(new Event(GUIDE_KEY));
  }
  const urlsRef = useRef(urls);
  useEffect(() => { urlsRef.current = urls; }, [urls]);
  const history = useRef<Project[]>([]);
  const lastHistoryPush = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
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
  const videoCount = project.clips.filter((clip) => clip.kind === "video").length;
  const photoCount = project.clips.length - videoCount;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const latest = useRef(project);
  useEffect(() => { latest.current = project; }, [project]);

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
        if (typeof data.reelId === "string" && /^[\da-f-]{36}$/i.test(data.reelId)) setReelId(data.reelId);
        if (Array.isArray(data.versions)) {
          // Signed links expire, so saved versions get fresh ones when they're played.
          setVersions(data.versions.flatMap((item: Version) => {
            const saved = projectSchema.safeParse(item?.project);
            return saved.success && typeof item.asset === "string" && typeof item.label === "string"
              ? [{ ...item, project: saved.data, signedAt: 0 }] : [];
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

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ project, previousSongs, animation, sharedPreviewVolume, reelId, versions }));
    } catch {
      // Editing remains available when this browser disables local storage.
    }
  }, [loaded, storageKey, project, previousSongs, animation, sharedPreviewVolume, reelId, versions]);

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

  function applySharedPreviewVolume(volume: number | null) {
    setSharedPreviewVolume(volume);
    if (video.current) setupPreviewAudio(video.current, Math.min(1, (volume ?? selected?.volume ?? 100) / 100));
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
          setError(reason instanceof Error ? reason.message : "The photo animation failed for an unknown reason. Fix: try again, or use Gentle photo zoom.");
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

  function updateClips(update: (clip: Clip) => Clip, all = false) {
    change((current) => ({ ...current, clips: current.clips.map((clip) => all || clip.id === selected.id ? update(clip) : clip) }));
  }

  function editClip(patch: Partial<Clip>) {
    updateClips((clip) => ({ ...clip, ...patch }));
  }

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

  /** Upload a ready file straight to storage and put it on the timeline. */
  async function storeFile(file: File, kind: Clip["kind"]) {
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
    await addMedia({ asset, url: signed.url }, file.name, kind);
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
    await storeFile(compressed, "video");
    return `“${access.name}” was ${megabytes(access.size)} in Drive, so it was compressed to ${megabytes(compressed.size)} on this phone.`;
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

  async function applyAiEdit(text?: string, reel = reelId) {
    // Frames are sent for typed edits too, so requests like “use the foam part of clip 2” can be seen.
    setBusy("Looking through your media…");
    const frames = await sampleProject(project, urls);
    setBusy(text ? "Applying your edit…" : "Planning your reel…");
    const result = await api<Plan>("draft", { project, selected: selected?.id ?? null, command: text, frames, reel });
    change(() => result.project, true);
    if (result.costs) setCosts(result.costs);
    setDrive(null);
    setCommand("");
    return result;
  }

  /** Swap the AI-chosen photos for generated motion clips, within the reel's budget. */
  async function animatePhotos(timeline: Project, ids: string[], reel: string, spent: number) {
    const affordable = Math.max(0, Math.floor((REEL_BUDGET_USD - spent + 1e-9) / ANIMATION_COST_USD));
    const chosen = ids.slice(0, affordable);
    const skipped: string[] = [];
    if (ids.length > chosen.length) skipped.push(`${ids.length - chosen.length} photo animation(s) skipped to stay within the ${formatUsd(REEL_BUDGET_USD)} budget.`);
    if (!chosen.length) return { timeline, skipped };
    setBusy(`Animating ${chosen.length} photo${chosen.length > 1 ? "s" : ""} with AI… about 1–2 minutes. Keep this tab open.`);
    const results = await Promise.allSettled(chosen.map(async (id) => {
      const photo = timeline.clips.find((clip) => clip.id === id)!;
      const ticket = await api<Ticket>("animate", { asset: photo.asset, reel });
      setCosts(ticket.costs);
      const media = await waitForAnimation(ticket);
      const clip = generatedClip(photo, media.asset, await readDuration(media.url));
      setUrls((all) => ({ ...all, [media.asset]: media.url }));
      return [id, setClipDuration({ ...clip, transition: photo.transition, punch: photo.punch }, photo.length)] as const;
    }));
    const replacements = new Map(results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []));
    for (const [index, result] of results.entries()) {
      if (result.status === "fulfilled") continue;
      const name = timeline.clips.find((clip) => clip.id === chosen[index])?.name ?? "A photo";
      const why = result.reason instanceof Error ? result.reason.message : "unknown error";
      skipped.push(`“${name}” wasn't animated, so the still photo was kept: ${why}`);
    }
    const animated = { ...timeline, clips: timeline.clips.map((clip) => replacements.get(clip.id) ?? clip) };
    if (replacements.size) change(() => animated);
    return { timeline: animated, skipped };
  }

  /** Find plates, let the owner confirm them, and return the timeline with blur boxes, or null if cancelled. */
  async function checkPlates(timeline: Project, reel: string): Promise<Project | null> {
    setBusy("Checking shots for number plates…");
    const problems = new Set<string>();
    const items: PlateReviewItem[] = [];
    for (const clip of timeline.clips) {
      const frames = await plateFrames(clip, urlsRef.current[clip.asset]);
      if (!frames.length) {
        problems.add(`“${clip.name}” couldn't be read on this device to look for plates. Check it by eye and add a blur box if needed.`);
        continue;
      }
      let boxes: BlurBox[] = [];
      try {
        const result = await api<PlateResponse>("plates", { reel, frames });
        boxes = result.boxes;
        setCosts(result.costs);
      } catch (reason) {
        problems.add(reason instanceof Error ? reason.message : "Automatic plate detection failed.");
      }
      const tracks = groupPlates(boxes);
      const busiest = frames.reduce((best, frame) =>
        boxes.filter((box) => box.t === frame.t).length > boxes.filter((box) => box.t === best.t).length ? frame : best, frames[Math.floor(frames.length / 2)]);
      for (const track of tracks) track.rep = track.boxes.find((box) => box.t === busiest.t) ?? track.boxes[0];
      items.push({
        clipId: clip.id, name: clip.name, frame: { jpeg: busiest.jpeg, t: busiest.t }, tracks,
        manual: clip.blur.filter((box) => box.t === null && !boxes.length),
      });
    }
    setBusy("Waiting for your number-plate check…");
    const decision = await new Promise<PlateDecision>((resolve) => setReview({ items, message: [...problems].join(" "), resolve }));
    setReview(null);
    if (!decision) return null;
    const blurById = new Map(decision.items.map((item) => [item.clipId,
      decision.blur ? [...item.tracks.filter((track) => track.on).flatMap((track) => track.boxes), ...item.manual] : []]));
    const clips = timeline.clips.map((clip) => ({ ...clip, blur: (blurById.get(clip.id) ?? clip.blur).slice(0, MAX_BLUR_BOXES) }));
    const checked = { ...timeline, clips, plateCheck: markPlatesReviewed({ ...timeline, clips }) };
    change(() => checked, true);
    return checked;
  }

  async function renderChecked(timeline: Project, reel: string, label: string) {
    const checked = platesReviewed(timeline) ? timeline : await checkPlates(timeline, reel);
    if (!checked) {
      setNote("Export cancelled. Your edit is still on the timeline.");
      return null;
    }
    setBusy("Exporting your reel… Keep this tab open.");
    await render(checked, label);
    return checked;
  }

  async function createAiReel() {
    const reel = crypto.randomUUID();
    setReelId(reel);
    setReport(null);
    const plan = await applyAiEdit(undefined, reel);
    const spent = plan.costs?.reel ?? 0;
    const { timeline, skipped } = await animatePhotos(plan.project, plan.animate, reel, spent);
    let rendered: Project | null;
    try {
      rendered = await renderChecked({ ...timeline, plateCheck: null }, reel, "AI reel");
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : "The render failed.";
      throw new Error(`The AI edit is saved on your timeline. ${detail} Tap Export to retry.`);
    }
    if (!rendered) return;
    const summary = await api<CostSummary>("costs", { reel }).catch(() => null);
    if (summary) setCosts(summary);
    setNote("");
    setReport({
      seconds: totalSeconds(timeline),
      note: plan.note,
      removed: plan.removed,
      skipped,
      cost: summary?.reel ?? null,
      plates: rendered.clips.reduce((total, clip) => total + groupPlates(clip.blur.filter((box) => box.t !== null)).length +
        clip.blur.filter((box) => box.t === null).length, 0),
    });
  }

  async function render(timeline: Project, label: string) {
    const result = await api<ReelExport>("render", { project: timeline, previous: previousSongs });
    const now = timestamp();
    setVersions((all) => [{
      id: crypto.randomUUID(), n: (all[0]?.n ?? 0) + 1, at: now, label, asset: result.asset, url: result.url, signedAt: now,
      seconds: totalSeconds(timeline), project: timeline,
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
    setExported({ asset: ready.asset, url: ready.url, suggestions: exported?.suggestions ?? suggestions });
    setLastRendered({ asset: ready.asset, url: ready.url, seconds: ready.seconds });
    setNote(`Restored v${version.n} to the timeline. Undo brings back what you had before.`);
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

  const locked = !loaded || Boolean(busy || animation);
  const photoUrls = project.clips.filter((clip) => clip.kind === "image" && urls[clip.asset]).map((clip) => urls[clip.asset]);
  const firstVideo = project.clips.find((clip) => clip.kind === "video" && urls[clip.asset]);
  const previewShots = { first: photoUrls[0], second: photoUrls[1], video: firstVideo && urls[firstVideo.asset] };
  const canDock = Boolean(lastRendered && previewScrolledPast);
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

  return <div className="space-y-4 pb-8" aria-busy={locked}>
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
    {guide && !review && <EditorGuide onClose={() => toggleGuide(false)} />}
    {(busy || animation || note || error) && <div role={error ? "alert" : "status"}
      className={`rounded-lg border px-3 py-2 text-sm ${error ? "border-red-400/40 text-red-200" : "border-white/10 text-zinc-200"} ${progress ? "fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-40 mx-auto max-w-lg bg-[#15151b]/95 shadow-2xl shadow-black/60 backdrop-blur" : ""}`}>
      <div className="flex items-center gap-2">
        {(busy || animation) && <LoaderCircle className="size-4 shrink-0 animate-spin" />}
        <span className="min-w-0">{error || busy || (animation && "Animating the photo with fal.ai…") || note}</span>
      </div>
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
      <p className="text-zinc-300">{report.plates ? `Blurred ${report.plates} number plate${report.plates > 1 ? "s" : ""}.` : "No number plates blurred."}</p>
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
        {drive && <div className="mt-3 space-y-1 rounded-lg border border-white/10 p-2" aria-label="Google Drive files">
          <div className="flex items-center justify-between gap-2 px-1 text-sm">
            <span className="truncate">{folderTrail.at(-1)?.name ?? "QTM Drive media"}</span>
            {folderTrail.length > 0 && <button className={button} disabled={locked} onClick={() => void run("Opening folder…", () => browse(folderTrail.slice(0, -1)))}>Back</button>}
            <button className={button} onClick={() => setDrive(null)}>Close</button>
          </div>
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
            <button type="button" disabled={locked} data-guide="create"
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 px-5 text-sm font-semibold text-white shadow-lg shadow-violet-900/40 transition hover:from-violet-500 hover:to-fuchsia-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300 disabled:opacity-50 sm:w-auto"
              onClick={() => void run("Starting your reel…", async () => {
                setCreatingReel(true);
                try { await createAiReel(); } finally { setCreatingReel(false); }
              })}>
              {creatingReel ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {creatingReel ? "Creating AI reel…" : "Create AI reel"}
            </button>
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
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-sm text-zinc-300">Shot type
                <select className={input + " mt-1"} disabled={locked} value={selected.role ?? ""}
                  onChange={(event) => editClip({ role: (event.target.value || null) as Role | null })}>
                  <option value="">Untagged</option>
                  {(Object.keys(ROLE_LABELS) as Role[]).map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
                </select>
              </label>
              {selected.kind === "video" && (project.effects.speedRamp || project.effects.slowMo || selected.speed !== "normal") &&
                <label className="text-sm text-zinc-300">Speed
                  <select className={input + " mt-1"} disabled={locked} value={selected.speed}
                    onChange={(event) => updateClips((clip) => setClipSpeed(clip, event.target.value as Clip["speed"]))}>
                    <option value="normal">Normal</option>
                    {(project.effects.slowMo || selected.speed === "slow") && <option value="slow">Slow-mo (0.5×)</option>}
                    {(project.effects.speedRamp || selected.speed === "fast") && <option value="fast">Fast (2×)</option>}
                    {(project.effects.speedRamp || selected.speed === "ramp") && <option value="ramp">Speed ramp (fast → slow)</option>}
                  </select>
                </label>}
              {selected.kind === "video" && <p className="rounded-lg border border-white/10 bg-white/5 p-3 text-sm text-zinc-300 sm:col-span-2">
                {sourceSeconds(selected) >= selected.sourceLength - 0.1 ? `Using the whole ${formatTime(selected.sourceLength)} clip.`
                  : `Using ${formatTime(sourceSeconds(selected))} of this ${formatTime(selected.sourceLength)} clip.`} Create AI reel picks the best part of each video for you,
                or type something like “use the foam part of clip {selectedIndex + 1}” below.
              </p>}
              {selected.kind === "image" && <Range label="Photo duration" suffix="s" min={MIN_CLIP_SECONDS}
                max={clipDurationLimit(selected)} value={selected.length} disabled={locked}
                onChange={(length) => updateClips((clip) => setClipDuration(clip, length))}
                bulk={photoCount > 1 ? {
                  label: "Apply to all photos", description: "Apply duration to all photos",
                  apply: () => updateClips((clip) => clip.kind === "image" ? setClipDuration(clip, selected.length) : clip, true),
                } : undefined} />}
              {(selected.kind === "video" || sharedPreviewVolume !== null) && <Range
                label={sharedPreviewVolume === null ? "Preview audio" : "Shared preview audio"} suffix="%" min={0}
                max={sharedPreviewVolume === null ? 150 : 100} value={sharedPreviewVolume ?? selected.volume} disabled={locked}
                onChange={(volume) => {
                  if (sharedPreviewVolume !== null) {
                    applySharedPreviewVolume(volume);
                  } else {
                    if (video.current) setupPreviewAudio(video.current, Math.min(1, volume / 100));
                    editClip({ volume });
                  }
                }}
                bulk={sharedPreviewVolume === null ? {
                  label: "Apply to all videos", description: "Apply preview audio to all videos",
                  apply: () => applySharedPreviewVolume(Math.round(previewVolume * 100)),
                } : {
                  label: "Use individual levels", description: "Use individual preview audio levels",
                  apply: () => applySharedPreviewVolume(null),
                }} />}
              {canEnhance(project, selected) && <Range label="Brightness" suffix="%" min={-20} max={20} value={selected.brightness} disabled={locked} onChange={(brightness) => editClip({ brightness })} />}
              <label className="text-sm text-zinc-300">Transition into clip
                <select className={input + " mt-1"} disabled={locked} value={selected.transition}
                  onChange={(event) => editClip({ transition: event.target.value as Clip["transition"] })}>
                  <option value="cut">Cut</option>
                  <option value="fade">Fade in from black</option>
                  {(project.effects.flash || selected.transition === "flash") && <option value="flash">Flash</option>}
                  {(project.effects.whip || selected.transition === "whip") && <option value="whip">Whip</option>}
                </select>
              </label>
              <div className="flex flex-wrap gap-x-4">
                {selected.kind === "image" && !selected.punch && <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-violet-400" disabled={locked} checked={selected.motion} onChange={(event) => editClip({ motion: event.target.checked })} /> Gentle photo zoom
                </label>}
                {(project.effects.punchIn || selected.punch) && <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-violet-400" disabled={locked} checked={selected.punch} onChange={(event) => editClip({ punch: event.target.checked })} /> Zoom punch-in
                </label>}
              </div>
            </div>
            {selected.kind === "image" && canEnhance(project, selected) && project.effects.animate && <button className={button}
              disabled={locked || !animationEnabled || project.clips.length >= MAX_CLIPS || (costs !== null && costs.reel + ANIMATION_COST_USD > REEL_BUDGET_USD)}
              onClick={() => void run("Submitting animation…", async () => {
                const ticket = await api<Ticket>("animate", { asset: selected.asset, reel: reelId });
                setCosts(ticket.costs);
                setAnimation({ id: ticket.id, signature: ticket.signature, clip: selected });
              })}><Sparkles className="size-4" /> Animate photo · {formatUsd(ANIMATION_COST_USD)}</button>}
          </div>}
        </section>

        <section className={`${panel} space-y-3 p-3 sm:p-4`} aria-label="Reel style" data-guide="style">
          <h2 className="font-medium">Reel style</h2>
          <div>
            <p className="text-sm text-zinc-300">Effects the AI can use</p>
            <p className="mb-2 text-xs text-zinc-500">{previewShots.first ? "Previews use your own shots." : "Previews use the QTM NSX until you add media."} Tap to turn an effect on or off.</p>
            <EffectStyles />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {EFFECTS.map((effect) => {
                const needsEnhance = ENHANCING_EFFECTS.includes(effect);
                const unavailable = (needsEnhance && !project.enhanceAfter) || (effect === "animate" && !animationEnabled);
                const on = project.effects[effect] && !unavailable;
                const note = effect === "animate" && !animationEnabled ? "Needs fal.ai set up"
                  : needsEnhance && !project.enhanceAfter ? "Turn on Enhance after shots" : undefined;
                return <EffectCard key={effect} effect={effect} label={EFFECT_LABELS[effect]} on={on} disabled={locked || unavailable} note={note}
                  first={previewShots.first} second={previewShots.second} video={previewShots.video}
                  onToggle={() => change((current) => ({ ...current, effects: { ...current.effects, [effect]: !current.effects[effect] } }))} />;
              })}
            </div>
          </div>
          <div className="space-y-1">
            <label className="flex min-h-11 items-center gap-2 text-sm"><input className="size-4 accent-violet-400" type="checkbox" checked={project.enhanceAfter} disabled={locked}
              onChange={(event) => change((current) => ({ ...current, enhanceAfter: event.target.checked }))} /> Enhance after shots</label>
            <p className="text-xs text-zinc-400">
              {project.enhanceAfter
                ? "After shots can get a light colour grade and AI photo motion. Before and process shots always stay original."
                : "Every shot keeps its original look. Turn this on to allow a light colour grade and AI photo motion on after shots only."}
              {project.enhanceAfter && !animationEnabled && " AI photo motion needs fal.ai to be configured."}
            </p>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input className="size-4 accent-violet-400" type="checkbox" checked={project.logo} disabled={locked}
              onChange={(event) => change((current) => ({ ...current, logo: event.target.checked }))} /> QTM Detailing end card</label>
          </div>
          <form className="flex flex-wrap gap-2" data-guide="command" onSubmit={(event) => {
            event.preventDefault();
            const text = command.trim();
            if (text) void run("Applying edit…", async () => {
              const result = await applyAiEdit(text);
              // Export straight away so the revised reel can be watched and compared with the last version.
              const exportedVersion = await renderChecked(result.project, reelId, `AI edit: “${text}”`);
              if (exportedVersion) setNote(`${result.note || "Edit applied."} The revised reel is ready; compare it with earlier versions under Versions.`);
            });
          }}>
            <input className={input + " min-w-0 flex-1 basis-44"} aria-label="Edit command" maxLength={400} value={command} disabled={locked || !project.clips.length}
              onChange={(event) => setCommand(event.target.value)} placeholder="Make it faster, or put the reveal last" />
            <button className={button} type="submit" disabled={locked || !project.clips.length || !command.trim()}><Sparkles className="size-4" /> Apply edit</button>
          </form>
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
          onClick={() => void run("Exporting your reel… Keep this tab open.", async () => { await renderChecked(project, reelId, "Your edits"); })}><Clapperboard className="size-5" /> {exported ? "Export again" : "Export"}</button>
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
      versions={versions.map((item) => ({ id: item.id, n: item.n, at: item.at, label: item.label, url: item.url, seconds: item.seconds, clips: item.project.clips.length }))}
      compare={compare} onCloseCompare={() => setCompare(null)}
      onPlay={(id) => void run("Opening version…", () => playVersion(id))}
      onCompare={(id) => void run("Opening versions…", () => compareVersion(id))}
      onRestore={(id) => void run("Restoring version…", () => restoreVersion(id))} />}

    {review && <PlateReview items={review.items} message={review.message} onDecide={review.resolve} />}
    {suggestions.length > 0 && <section className={`${panel} space-y-3 p-3 sm:p-4`} aria-label="Music suggestions" data-guide="music">
      <div className="flex items-center gap-2"><Music2 className="size-4 text-violet-300" /><h2 className="font-medium">Music suggestions</h2></div>
      <p className="text-sm text-zinc-400">Business accounts only get commercially cleared music, so search these styles in the Edits or Instagram audio library. The example songs show the sound to look for; if one isn’t in your library, search the style instead. The reel is cut to a 124 BPM beat; tracks near the BPM shown line up best.</p>
      <ul className="grid gap-2 md:grid-cols-2">
        {suggestions.map((song) => <li key={song.style} className="space-y-1 rounded-lg border border-white/10 bg-black/15 p-3">
          <p className="break-words text-sm font-semibold">{song.style}</p>
          <p className="text-xs text-violet-300">Search “{song.search}” · ~{song.bpm} BPM</p>
          {song.examples?.length ? <div className="text-sm">
            <p className="text-xs text-zinc-500">Songs in this style</p>
            <ul className="mt-0.5 space-y-0.5">{song.examples.map((track) => <li key={track} className="flex gap-1.5 text-zinc-200"><Music2 className="mt-1 size-3 shrink-0 text-violet-300" aria-hidden="true" />{track}</li>)}</ul>
          </div> : null}
          <p className="text-sm text-zinc-300">{song.section}</p>
          <p className="text-sm text-zinc-300"><span className="mr-2 font-semibold tabular-nums text-white">{formatTime(song.time)}</span>{song.sync}</p>
        </li>)}
      </ul>
    </section>}

  </div>;
}
