"use client";

import { useEffect, useRef } from "react";
import { Check } from "lucide-react";
import type { Effect } from "@/lib/video/project";

/** A stand-in shot for when no media has been imported yet. */
const SAMPLE = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 160">
<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b2a63"/><stop offset=".6" stop-color="#14141c"/></linearGradient>
<linearGradient id="c" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#9aa4b5"/><stop offset=".5" stop-color="#eef2f7"/><stop offset="1" stop-color="#7d8798"/></linearGradient></defs>
<rect width="90" height="160" fill="url(#s)"/><rect y="112" width="90" height="48" fill="#202028"/>
<path d="M8 104c2-9 9-12 18-14l10-10c4-3 8-4 13-4h10c5 0 9 2 12 6l6 8c7 1 11 4 12 10v8H8z" fill="url(#c)"/>
<path d="M39 82h9v9H33zM51 82h7c3 0 5 1 7 4l3 5H51z" fill="#28324a"/>
<circle cx="25" cy="111" r="8" fill="#111"/><circle cx="25" cy="111" r="4" fill="#777"/>
<circle cx="70" cy="111" r="8" fill="#111"/><circle cx="70" cy="111" r="4" fill="#777"/>
<rect x="40" y="100" width="12" height="4" rx="1" fill="#f5d90a"/></svg>`)}`;

const DESCRIPTIONS: Record<Effect, string> = {
  punchIn: "Quick zoom into the shot",
  speedRamp: "Fast, then drops into slow-mo",
  slowMo: "Half-speed playback",
  flash: "White flash between shots",
  whip: "Blurred swipe between shots",
  shake: "Short camera jolt on the cut",
  grade: "Richer colour and contrast",
  animate: "AI turns a photo into motion",
};

const CSS = `
.fx-frame{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.fx-punchIn .fx-a{animation:fx-punch 2.2s cubic-bezier(.2,.8,.2,1) infinite}
@keyframes fx-punch{0%,20%{transform:scale(1)}35%,90%{transform:scale(1.15)}100%{transform:scale(1)}}
.fx-pan .fx-a{transform:scale(1.35)}
.fx-slowMo .fx-a{animation:fx-pan 4s linear infinite alternate}
.fx-speedRamp .fx-a{animation:fx-ramp 3s infinite}
@keyframes fx-pan{from{transform:scale(1.35) translateX(-11%)}to{transform:scale(1.35) translateX(11%)}}
@keyframes fx-ramp{0%{transform:scale(1.35) translateX(-11%);animation-timing-function:linear}25%{transform:scale(1.35) translateX(6%);animation-timing-function:linear}90%{transform:scale(1.35) translateX(11%)}100%{transform:scale(1.35) translateX(-11%)}}
.fx-flash .fx-b{animation:fx-cut 2.4s steps(1) infinite}
.fx-flash .fx-white{background:#fff;animation:fx-white 2.4s infinite}
@keyframes fx-cut{0%,49.9%{opacity:0}50%,100%{opacity:1}}
@keyframes fx-white{0%,42%{opacity:0}50%{opacity:1}62%,100%{opacity:0}}
.fx-whip .fx-a{animation:fx-whip-out 2.4s infinite}
.fx-whip .fx-b{animation:fx-whip-in 2.4s infinite}
@keyframes fx-whip-out{0%,40%{transform:translateX(0);filter:blur(0)}50%,100%{transform:translateX(-110%);filter:blur(6px)}}
@keyframes fx-whip-in{0%,40%{transform:translateX(110%);filter:blur(6px)}50%{transform:translateX(0);filter:blur(3px)}60%,95%{filter:blur(0);transform:translateX(0)}100%{transform:translateX(0);filter:blur(0)}}
.fx-shake .fx-a{animation:fx-shake 2s infinite}
@keyframes fx-shake{0%{transform:scale(1.06) translate(0,0)}4%{transform:scale(1.06) translate(-4%,2%)}8%{transform:scale(1.06) translate(3%,-3%)}12%{transform:scale(1.06) translate(-2%,2%)}16%{transform:scale(1.06) translate(1%,-1%)}20%,100%{transform:scale(1.06) translate(0,0)}}
.fx-grade .fx-b{filter:contrast(1.12) saturate(1.35) brightness(1.03);clip-path:inset(0 0 0 50%);animation:fx-wipe 3s ease-in-out infinite alternate}
.fx-grade .fx-line{left:50%;width:2px;background:#fff;animation:fx-line 3s ease-in-out infinite alternate}
@keyframes fx-wipe{from{clip-path:inset(0 0 0 85%)}to{clip-path:inset(0 0 0 15%)}}
@keyframes fx-line{from{left:85%}to{left:15%}}
.fx-animate .fx-a{animation:fx-motion 5s ease-in-out infinite alternate}
@keyframes fx-motion{from{transform:scale(1.05) translate(-3%,1%) rotate(-.6deg)}to{transform:scale(1.18) translate(3%,-2%) rotate(.6deg)}}
@media (prefers-reduced-motion:reduce){.fx-stage *{animation-play-state:paused!important}}
`;

/** Plays a real video at the effect's speed when one has been imported. */
function SpeedVideo({ url, effect }: { url: string; effect: "slowMo" | "speedRamp" }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.playbackRate = effect === "slowMo" ? 0.5 : 2;
    if (effect !== "speedRamp") return;
    let fast = true;
    // Mirror the render: about 40% of the shot at 2×, the rest at 0.6×.
    const timer = window.setInterval(() => {
      fast = !fast;
      video.playbackRate = fast ? 2 : 0.6;
    }, 1200);
    return () => window.clearInterval(timer);
  }, [effect, url]);
  return <video ref={ref} className="fx-frame" src={url} muted playsInline autoPlay loop preload="metadata" aria-hidden="true" />;
}

export function EffectCard({ effect, label, on, disabled, note, first, second, video, onToggle }: {
  effect: Effect; label: string; on: boolean; disabled: boolean; note?: string;
  first?: string; second?: string; video?: string; onToggle: () => void;
}) {
  const a = first ?? SAMPLE;
  const b = second ?? first ?? SAMPLE;
  const speed = effect === "slowMo" || effect === "speedRamp";
  const twoShots = effect === "flash" || effect === "whip" || effect === "grade";
  return <button type="button" aria-pressed={on} disabled={disabled} onClick={onToggle}
    aria-label={`${label}: ${DESCRIPTIONS[effect]}. ${on ? "On" : "Off"}${note ? `. ${note}` : ""}`}
    className={`group flex min-w-0 flex-col overflow-hidden rounded-xl border-2 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300 disabled:opacity-40 ${on ? "border-violet-400 bg-violet-500/15" : "border-white/10 bg-white/5 hover:border-white/30"}`}>
    <span className={`fx-stage fx-${effect} ${speed && !video ? "fx-pan" : ""} relative block aspect-[9/16] w-full overflow-hidden bg-black ${on ? "" : "grayscale-[60%]"}`} aria-hidden="true">
      {speed && video
        ? <SpeedVideo url={video} effect={effect} />
        // eslint-disable-next-line @next/next/no-img-element
        : <img className="fx-frame fx-a" src={a} alt="" draggable={false} />}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {twoShots && <img className="fx-frame fx-b" src={effect === "grade" ? a : b} alt="" draggable={false} />}
      {effect === "flash" && <span className="fx-frame fx-white" />}
      {effect === "grade" && <>
        <span className="fx-line absolute inset-y-0" />
        <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-[9px] text-white">Before</span>
        <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[9px] text-white">After</span>
      </>}
      {speed && <span className="absolute bottom-1 left-1 whitespace-nowrap rounded bg-black/70 px-1 text-[9px] font-semibold text-white">{effect === "slowMo" ? "0.5×" : "2×→0.6×"}</span>}
      <span className={`absolute top-1 right-1 grid size-5 place-items-center rounded-full ${on ? "bg-violet-500 text-white" : "border border-white/40 bg-black/50 text-transparent"}`}>
        <Check className="size-3" />
      </span>
    </span>
    <span className="block p-1.5">
      <span className={`block text-xs font-medium leading-tight ${on ? "text-white" : "text-zinc-400"}`}>{label}</span>
      {note
        ? <span className="mt-0.5 block text-[10px] leading-tight text-amber-300/80">{note}</span>
        : <span className="mt-0.5 hidden text-[10px] leading-tight text-zinc-500 sm:block">{DESCRIPTIONS[effect]}</span>}
    </span>
  </button>;
}

export function EffectStyles() {
  return <style>{CSS}</style>;
}
