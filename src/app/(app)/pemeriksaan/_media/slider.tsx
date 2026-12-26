"use client";
// Geser (CW-8): the photo before over the photo after in one frame; the line between them is a native range input, so arrow keys, Home and End, a finger and
// a mouse all move it. Only for two photos of one angle: over another angle the line would show a difference that is not there.
import { useState } from "react";

export function PhotoSlider({ width, height, before, after, labels }: { width: number; height: number; before: React.ReactNode; after: React.ReactNode; labels: [string, string] }) {
  const [at, setAt] = useState(50);
  return (
    // A portrait photo stays inside the window: three quarters of its height decide how wide the frame may be.
    <div className="grid min-w-0 gap-1" style={{ maxWidth: `${Math.round((7500 * width) / height) / 100}dvh` }}>
      <div className="relative min-w-0 touch-pan-y overflow-hidden rounded-lg bg-muted outline-offset-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring" style={{ aspectRatio: `${width} / ${height}` }}>
        <div className="absolute inset-0">{after}</div>
        <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }}>{before}</div>
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-card shadow-md" style={{ left: `${at}%` }}>
          <span className="absolute left-1/2 top-1/2 grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-border bg-card text-sm text-foreground shadow-md">↔</span>
        </div>
        <input type="range" min={0} max={100} step={1} value={at} onChange={(e) => setAt(Number(e.target.value))}
          aria-label="Geser batas foto sebelum dan sesudah" aria-valuetext={`${at} persen foto sebelum, ${100 - at} persen foto sesudah`}
          className="absolute inset-0 m-0 size-full cursor-ew-resize appearance-none opacity-0 [&::-moz-range-thumb]:h-full [&::-moz-range-thumb]:w-11 [&::-webkit-slider-runnable-track]:h-full [&::-webkit-slider-thumb]:h-full [&::-webkit-slider-thumb]:w-11 [&::-webkit-slider-thumb]:appearance-none" />
      </div>
      <div className="flex min-w-0 flex-wrap justify-between gap-x-4 gap-y-1 text-sm [overflow-wrap:anywhere]"><span>{labels[0]}</span><span>{labels[1]}</span></div>
    </div>
  );
}
