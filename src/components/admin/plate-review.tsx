"use client";

import { useRef, useState, type PointerEvent } from "react";
import { ChevronDown, ScanSearch, SquareDashedMousePointer, X } from "lucide-react";
import type { BlurBox } from "@/lib/video/project";

export type PlateTrack = { id: string; boxes: BlurBox[]; rep: BlurBox; on: boolean };
export type PlateReviewItem = {
  clipId: string;
  name: string;
  frame: { jpeg: string; t: number | null };
  tracks: PlateTrack[];
  manual: BlurBox[];
};
export type PlateDecision = { blur: boolean; items: PlateReviewItem[] } | null;

/** Group boxes seen at different times into plates, by how close their centres are. */
export function groupPlates(boxes: BlurBox[]): PlateTrack[] {
  const tracks: PlateTrack[] = [];
  const sorted = [...boxes].sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
  for (const box of sorted) {
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const match = tracks.find((track) => {
      const last = track.boxes.at(-1)!;
      return last.t !== box.t && Math.hypot(last.x + last.w / 2 - cx, last.y + last.h / 2 - cy) < 0.12;
    });
    if (match) match.boxes.push(box);
    else tracks.push({ id: crypto.randomUUID(), boxes: [box], rep: box, on: true });
  }
  return tracks;
}

const percent = (value: number) => `${(value * 100).toFixed(2)}%`;

function ReviewFrame({ item, onChange }: { item: PlateReviewItem; onChange: (item: PlateReviewItem) => void }) {
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const frame = useRef<HTMLDivElement>(null);

  function point(event: PointerEvent) {
    const rect = frame.current!.getBoundingClientRect();
    return {
      x: Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1),
      y: Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1),
    };
  }

  function finish() {
    if (draft) {
      const x = Math.min(draft.x0, draft.x1);
      const y = Math.min(draft.y0, draft.y1);
      const w = Math.abs(draft.x1 - draft.x0);
      const h = Math.abs(draft.y1 - draft.y0);
      if (w > 0.02 && h > 0.01) onChange({ ...item, manual: [...item.manual, { t: null, x, y, w, h }] });
    }
    setDraft(null);
  }

  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="min-w-0 break-all text-sm font-medium">{item.name}</p>
      <button type="button" aria-pressed={drawing} onClick={() => setDrawing(!drawing)}
        className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm ${drawing ? "border-violet-400/60 bg-violet-500/25 text-white" : "border-white/15 bg-white/5 text-zinc-200"}`}>
        <SquareDashedMousePointer className="size-4" /> {drawing ? "Done drawing" : "Add blur box"}
      </button>
    </div>
    {drawing && <p className="text-xs text-violet-200">Drag over a plate the AI missed. It will be blurred for this whole shot.</p>}
    <div ref={frame} className={`relative mx-auto w-fit max-w-full select-none overflow-hidden rounded-lg ${drawing ? "cursor-crosshair touch-none" : ""}`}
      onPointerDown={(event) => {
        if (!drawing || (event.target as HTMLElement).closest("button")) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const { x, y } = point(event);
        setDraft({ x0: x, y0: y, x1: x, y1: y });
      }}
      onPointerMove={(event) => {
        if (!draft) return;
        const { x, y } = point(event);
        setDraft({ ...draft, x1: x, y1: y });
      }}
      onPointerUp={finish} onPointerCancel={() => setDraft(null)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={item.frame.jpeg} alt={`Frame from ${item.name}`} draggable={false} className="block max-h-[55dvh] w-auto max-w-full" />
      {item.tracks.map((track, index) => <button key={track.id} type="button"
        aria-pressed={track.on} aria-label={`Plate ${index + 1}: ${track.on ? "will be blurred, tap to keep" : "kept, tap to blur"}`}
        onClick={() => onChange({ ...item, tracks: item.tracks.map((other) => other.id === track.id ? { ...other, on: !other.on } : other) })}
        className={`absolute min-h-6 min-w-6 rounded-sm border-2 ${track.on ? "border-violet-400 bg-violet-500/50 backdrop-blur-sm" : "border-dashed border-white/80 bg-transparent"}`}
        style={{ left: percent(track.rep.x), top: percent(track.rep.y), width: percent(track.rep.w), height: percent(track.rep.h) }} />)}
      {item.manual.map((box, index) => <button key={index} type="button" aria-label={`Remove blur box ${index + 1}`}
        onClick={() => onChange({ ...item, manual: item.manual.filter((_, other) => other !== index) })}
        className="absolute grid min-h-6 min-w-6 place-items-center rounded-sm border-2 border-violet-400 bg-violet-500/50 backdrop-blur-sm"
        style={{ left: percent(box.x), top: percent(box.y), width: percent(box.w), height: percent(box.h) }}>
        <X className="size-3.5 text-white" aria-hidden="true" />
      </button>)}
      {draft && <span className="pointer-events-none absolute border-2 border-dashed border-violet-300 bg-violet-400/20" style={{
        left: percent(Math.min(draft.x0, draft.x1)), top: percent(Math.min(draft.y0, draft.y1)),
        width: percent(Math.abs(draft.x1 - draft.x0)), height: percent(Math.abs(draft.y1 - draft.y0)),
      }} />}
    </div>
  </div>;
}

export function PlateReview({ items: initial, message, onDecide }: {
  items: PlateReviewItem[];
  message: string;
  onDecide: (decision: PlateDecision) => void;
}) {
  const [items, setItems] = useState(initial);
  const [showClear, setShowClear] = useState(false);
  const found = items.filter((item) => item.tracks.length);
  const clear = items.filter((item) => !item.tracks.length);
  const selected = items.reduce((total, item) => total + item.tracks.filter((track) => track.on).length + item.manual.length, 0);
  const update = (next: PlateReviewItem) => setItems((all) => all.map((item) => item.clipId === next.clipId ? next : item));
  const detectedCount = found.reduce((total, item) => total + item.tracks.length, 0);

  return <div role="dialog" aria-modal="true" aria-labelledby="plate-review-title"
    className="fixed inset-0 z-50 flex flex-col bg-black/80 backdrop-blur-sm sm:items-center sm:justify-center sm:p-6">
    <div className="flex max-h-full min-h-0 w-full flex-1 flex-col bg-[#15151b] sm:max-w-2xl sm:flex-none sm:rounded-xl sm:border sm:border-white/10">
      <header className="flex items-start justify-between gap-3 border-b border-white/10 p-4">
        <div>
          <h2 id="plate-review-title" className="flex items-center gap-2 font-semibold"><ScanSearch className="size-5 text-violet-300" /> Check number plates</h2>
          <p className="mt-1 text-sm text-zinc-300">
            {detectedCount
              ? `Found ${detectedCount} plate${detectedCount > 1 ? "s" : ""} in ${found.length} shot${found.length > 1 ? "s" : ""}. Tap a box to keep that plate visible.`
              : "No plates were found automatically. Add a blur box over any the AI missed."}
          </p>
          {message && <p className="mt-1 text-sm text-amber-200">{message}</p>}
        </div>
        <button type="button" className="-m-2 grid size-11 shrink-0 place-items-center text-zinc-300 hover:text-white" aria-label="Cancel export" onClick={() => onDecide(null)}>
          <X className="size-5" />
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        {found.map((item) => <ReviewFrame key={item.clipId} item={item} onChange={update} />)}
        {clear.length > 0 && <div className="space-y-4">
          <button type="button" aria-expanded={showClear} onClick={() => setShowClear(!showClear)}
            className="flex min-h-11 w-full items-center justify-between rounded-lg border border-white/10 px-3 text-left text-sm text-zinc-300">
            {clear.length} shot{clear.length > 1 ? "s" : ""} with no plates found
            <ChevronDown className={`size-4 transition ${showClear ? "rotate-180" : ""}`} />
          </button>
          {showClear && clear.map((item) => <ReviewFrame key={item.clipId} item={item} onChange={update} />)}
        </div>}
      </div>
      <footer className="flex flex-col gap-2 border-t border-white/10 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:flex-row-reverse">
        <button type="button" disabled={!selected} onClick={() => onDecide({ blur: true, items })}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-violet-400/50 bg-violet-500/30 px-4 text-sm font-medium text-white hover:bg-violet-500/45 disabled:opacity-40">
          Blur {selected} plate{selected === 1 ? "" : "s"} and export
        </button>
        <button type="button" onClick={() => onDecide({ blur: false, items })}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-white/15 bg-white/5 px-4 text-sm font-medium text-white hover:bg-white/10">
          Export without blurring
        </button>
      </footer>
    </div>
  </div>;
}
