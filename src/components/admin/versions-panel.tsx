"use client";

import { useRef } from "react";
import { Clapperboard, Columns2, History, Pencil, Play, RotateCcw, Trash2, X } from "lucide-react";
import { formatTime } from "@/lib/video/project";

export type VersionSummary = {
  id: string; reel: string; name: string; at: number; label: string; url: string; seconds: number; clips: number; thumbnail: string | null;
};

const button = "inline-flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-lg border border-white/15 px-2 text-sm [&_svg]:shrink-0 text-white transition hover:bg-white/10 disabled:opacity-40";

function clock(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** Two versions side by side, started together so the edits can be compared beat for beat. */
function Compare({ left, right, onClose }: { left: VersionSummary; right: VersionSummary; onClose: () => void }) {
  const videos = useRef<(HTMLVideoElement | null)[]>([]);
  function playBoth() {
    for (const video of videos.current) {
      if (!video) continue;
      video.currentTime = 0;
      void video.play().catch(() => undefined);
    }
  }
  return <div className="space-y-2 rounded-xl border border-violet-400/40 bg-violet-500/10 p-2 sm:p-3" aria-label="Compare versions">
    <div className="flex items-center justify-between gap-2">
      <p className="min-w-0 text-sm font-medium">Comparing {left.name} and {right.name}</p>
      <button type="button" className="grid size-11 place-items-center rounded-lg text-zinc-300 hover:bg-white/10" aria-label="Close comparison" onClick={onClose}><X className="size-5" /></button>
    </div>
    <div className="grid grid-cols-2 gap-2">
      {[left, right].map((version, index) => <figure key={version.id} className="min-w-0">
        <video ref={(element) => { videos.current[index] = element; }} src={`${version.url}#t=0.1`} className="aspect-[9/16] w-full rounded-lg bg-black object-contain"
          controls playsInline preload="auto" muted />
        <figcaption className="mt-1 text-xs leading-tight text-zinc-300">
          <span className="font-semibold text-white">{version.name}</span> · {formatTime(version.seconds)}<br />
          <span className="text-zinc-400">{version.label}</span>
        </figcaption>
      </figure>)}
    </div>
    <button type="button" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-violet-600 text-base font-semibold text-white hover:bg-violet-500" onClick={playBoth}>
      <Play className="size-5" /> Play both from the start
    </button>
  </div>;
}

export function VersionsPanel({ versions, current, compare, disabled, onPlay, onCompare, onCloseCompare, onRestore, onDelete, onRename }: {
  versions: VersionSummary[]; current: string | null; compare: [string, string] | null; disabled: boolean;
  onPlay: (id: string) => void; onCompare: (id: string) => void; onCloseCompare: () => void; onRestore: (id: string) => void;
  onDelete: (ids: string[]) => void; onRename: (id: string) => void;
}) {
  const left = compare && versions.find((version) => version.id === compare[0]);
  const right = compare && versions.find((version) => version.id === compare[1]);
  return <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3 sm:p-4" aria-label="Versions" data-guide="versions">
    <div className="flex items-center gap-2"><History className="size-4 text-violet-300" /><h2 className="font-medium">Versions</h2>
      <span className="min-w-0 flex-1 truncate text-xs text-zinc-500">Every export is kept here</span>
      <button type="button" className={`${button} border-red-400/30 text-red-200 hover:bg-red-500/10`} disabled={disabled}
        onClick={() => {
          if (window.confirm(`Delete all ${versions.length} version${versions.length > 1 ? "s" : ""}? The videos are deleted from storage and can't be brought back. Your timeline stays as it is.`)) {
            onDelete(versions.map((version) => version.id));
          }
        }}><Trash2 className="size-4" /> Delete all</button></div>
    {left && right && <Compare left={left} right={right} onClose={onCloseCompare} />}
    <ul className="space-y-2">
      {versions.map((version, index) => {
        // “Latest” marks the newest version of each reel.
        const latest = versions.findIndex((item) => item.reel === version.reel) === index;
        return <li key={version.id} className={`rounded-xl border p-3 ${version.id === current ? "border-violet-400/60 bg-violet-500/10" : "border-white/10 bg-black/15"}`}>
          <div className="flex gap-3">
            <button type="button" className="relative aspect-[9/16] w-16 shrink-0 overflow-hidden rounded-lg bg-black disabled:opacity-40" disabled={disabled}
              aria-label={`Watch ${version.name}`} onClick={() => onPlay(version.id)}>
              {version.thumbnail
                // eslint-disable-next-line @next/next/no-img-element -- a tiny inline JPEG kept on this device
                ? <img src={version.thumbnail} alt="" className="h-full w-full object-cover" />
                : <Clapperboard className="absolute inset-0 m-auto size-5 text-zinc-600" />}
              <Play className="absolute bottom-1 right-1 size-4 fill-white/80 text-white/80 drop-shadow" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-1">
                <div className="min-w-0">
                  <button type="button" className="-mx-1 flex min-h-8 max-w-full items-center gap-1 rounded px-1 text-left text-sm font-semibold hover:bg-white/10 disabled:opacity-40"
                    disabled={disabled} title="Rename this reel" aria-label={`Rename ${version.name}`} onClick={() => onRename(version.id)}>
                    <span className="truncate">{version.name}</span><Pencil className="size-3 shrink-0 text-zinc-500" />
                  </button>
                  <p className="text-xs tabular-nums text-zinc-500">
                    {latest && <span className="mr-1.5 rounded bg-violet-500/30 px-1.5 text-[11px] text-violet-100">Latest</span>}
                    {formatTime(version.seconds)} · {version.clips} shots · {clock(version.at)}
                  </p>
                </div>
                <button type="button" className="grid size-11 shrink-0 place-items-center rounded-lg text-zinc-400 hover:bg-red-500/10 hover:text-red-200 disabled:opacity-40"
                  disabled={disabled} aria-label={`Delete ${version.name}`} title="Delete this version"
                  onClick={() => {
                    if (window.confirm(`Delete ${version.name}? The video is deleted from storage and can't be brought back.`)) onDelete([version.id]);
                  }}><Trash2 className="size-4" /></button>
              </div>
              <p className="mt-0.5 line-clamp-2 text-sm text-zinc-300">{version.label}</p>
            </div>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2">
            <button type="button" className={button} disabled={disabled} onClick={() => onPlay(version.id)}><Play className="size-4" /> Watch</button>
            <button type="button" className={button} disabled={disabled || versions.length < 2} onClick={() => onCompare(version.id)}>
              <Columns2 className="size-4" /> Compare</button>
            <button type="button" className={button} disabled={disabled} onClick={() => onRestore(version.id)}
              title="Put this version's edit back on the timeline"><RotateCcw className="size-4" /> Restore</button>
          </div>
        </li>;
      })}
    </ul>
  </section>;
}
