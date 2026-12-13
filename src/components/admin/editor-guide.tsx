"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, X } from "lucide-react";

type Step = { target: string; title: string; body: string; missing?: string };

const STEPS: Step[] = [
  {
    target: "media", title: "1. Add your media",
    body: "Tap Phone files or Google Drive and pick about 12 photos and clips from the job: before, during and after. Big phone videos are compressed automatically. Or skip this and use a Drive folder in step 3.",
  },
  {
    target: "timeline", title: "2. Your timeline",
    body: "Every photo and clip appears here as a card. Hold Drag to reorder, or tap a card to move or remove it. Undo is at the top.",
    missing: "Add some media first and your cards appear here.",
  },
  {
    target: "create", title: "3. Describe your reel",
    body: "Type what you want, or tap one of the example prompts (Shuffle shows more). Pick a length (Auto, 15, 30, 45 or 60 seconds, logo included), then tap Create AI reel. The AI picks the order, cuts, captions and effects and exports the video. You can switch apps while it works: it picks up where it left off when you come back, and a bar at the top shows the progress. Every reel stays under $3.",
  },
  {
    target: "drive-folder", title: "4. Or use a Drive folder",
    body: "Tap Use a Drive folder right under the prompt, open the job folder and tap Use this folder. It shows in the prompt box; tap its X to remove it. The AI picks the best 15 files and makes the reel. You can also just name the folder in your prompt, like “use the Golf GTI folder”.",
    missing: "Connect Google Drive to use a folder. Once a folder is picked, it shows as a chip in the prompt box.",
  },
  {
    target: "create", title: "5. Ask for changes",
    body: "Once a reel is on the timeline, type changes like “make it shorter” or “add neon to the last shot” and tap Apply changes. A length button resizes it; Auto keeps its length. You get a new version straight away. With an empty timeline, the box makes a new reel instead.",
  },
  {
    target: "export", title: "6. Export and share",
    body: "Download the MP4, share it to Instagram or save it to Drive. Export again after reordering or removing cards yourself.",
  },
  {
    target: "versions", title: "7. Compare versions",
    body: "Every export is saved as a version, named after the Drive folder (like “Alfa Romeo Brera V1”); each new reel starts again at V1. Tap the name to rename it, or the picture to watch it. Watch any of them, compare two side by side, or restore an older one. The bin deletes one version and Delete all clears the list; deleted videos can't be brought back.",
    missing: "Versions appear here after your first reel.",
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
