"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, X } from "lucide-react";

type Step = { target: string; title: string; body: string; missing?: string };

const STEPS: Step[] = [
  {
    target: "media", title: "1. Add your media",
    body: "Tap Phone files or Google Drive and pick about 12 photos and clips from the job: before, during and after. Big phone videos are compressed automatically.",
  },
  {
    target: "timeline", title: "2. Your timeline",
    body: "Every photo and clip appears here as a card, with a Photo or Video badge. Hold Drag to reorder, and tap a card to edit it.",
    missing: "Add some media first and your cards appear here.",
  },
  {
    target: "create", title: "3. Create AI reel",
    body: "The one-tap option. The AI tags before/after shots, picks the best moments, cuts to the beat, adds effects, checks number plates with you, and exports the video. It costs a few cents and never more than $3 per reel.",
    missing: "This button appears once you've added media.",
  },
  {
    target: "clip", title: "4. Fine-tune a shot",
    body: "Change the shot type, trim, speed, transition, or zoom punch-in for the selected card. Undo is at the top of the timeline.",
    missing: "Tap a card on the timeline to see these settings.",
  },
  {
    target: "style", title: "5. Choose your effects",
    body: "Each tile previews an effect. Tap to switch it on or off; the AI only uses the ones that are on. Enhance after shots allows a light colour grade, and before shots always stay original.",
  },
  {
    target: "command", title: "6. Ask for changes",
    body: "Type plain requests like “make it faster” or “put the reveal last” and tap Apply edit. The AI re-exports the reel straight away so you can watch the change.",
  },
  {
    target: "export", title: "7. Export and share",
    body: "Export makes the silent MP4. You'll be asked to confirm number-plate blurring first. Then download it, share it to Instagram or save it to Drive.",
  },
  {
    target: "versions", title: "8. Compare versions",
    body: "Every export is saved as a version. Watch any of them, compare two side by side, or restore an older edit to the timeline.",
    missing: "Versions appear here after your first export.",
  },
  {
    target: "music", title: "9. Add music in Instagram",
    body: "After exporting you'll get music styles with example songs at the reel's tempo. Add the track in Instagram or Edits.",
    missing: "Music suggestions appear here after your first export.",
  },
];

const exists = (target: string) => Boolean(document.querySelector(`[data-guide="${target}"]`));

const HIGHLIGHT = ["scroll-mt-24", "ring-2", "ring-violet-400", "ring-offset-2", "ring-offset-[#0c0c10]", "rounded-xl"];

/** A step-by-step walkthrough that points at each part of the editor. */
export function EditorGuide({ onClose }: { onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [found, setFound] = useState(() => exists(STEPS[0].target));
  const step = STEPS[index];
  function go(next: number) {
    setIndex(next);
    setFound(exists(STEPS[next].target));
  }

  useEffect(() => {
    const element = document.querySelector<HTMLElement>(`[data-guide="${step.target}"]`);
    if (!element) return;
    element.classList.add(...HIGHLIGHT);
    // Scroll to the top so the guide card at the bottom never covers the target.
    element.scrollIntoView({ behavior: "smooth", block: "start" });
    return () => element.classList.remove(...HIGHLIGHT);
  }, [step.target]);

  const last = index === STEPS.length - 1;
  return <div role="dialog" aria-label="Video editor guide" aria-live="polite"
    className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 mx-auto max-w-md rounded-2xl border border-violet-400/40 bg-[#17131f]/95 p-4 shadow-2xl shadow-black/60 backdrop-blur">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-violet-300">Guide · {index + 1} of {STEPS.length}</p>
        <h2 className="mt-0.5 font-semibold text-white">{step.title}</h2>
      </div>
      <button type="button" className="-mt-1 -mr-1 grid size-11 shrink-0 place-items-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
        aria-label="Turn the guide off" onClick={onClose}><X className="size-5" /></button>
    </div>
    <p className="mt-1 text-sm leading-relaxed text-zinc-300">{step.body}</p>
    {!found && step.missing && <p className="mt-2 text-xs text-amber-300">{step.missing}</p>}
    <div className="mt-3 flex items-center gap-2">
      <div className="mr-auto flex gap-1" aria-hidden="true">
        {STEPS.map((item, dot) => <span key={item.target} className={`h-1.5 rounded-full transition-all ${dot === index ? "w-4 bg-violet-400" : "w-1.5 bg-white/20"}`} />)}
      </div>
      <button type="button" disabled={index === 0} onClick={() => go(index - 1)}
        className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-white/15 px-3 text-sm text-white disabled:opacity-30"><ArrowLeft className="size-4" /> Back</button>
      <button type="button" onClick={() => last ? onClose() : go(index + 1)}
        className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-500">
        {last ? "Finish" : <>Next <ArrowRight className="size-4" /></>}
      </button>
    </div>
  </div>;
}
