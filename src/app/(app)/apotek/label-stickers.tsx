"use client";
// The stickers of one or more etiket in the paper size of this device (GW-3): in print one sticker on each page, on the screen only as a preview.
// How many a label needs is measured here, in the font it is printed in (label-text.ts divides it). Without scripts each label is one sticker.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "cn";
import { type LabelBlock, LABEL_SIZES, labelBlocks, type LabelSize, labelSize, type LabelText, stickers } from "./label-text";
import "./label.css";

// The paper belongs to the printer of this device, so the choice stays on the device.
const KEY = "apotek.ukuran-etiket";
const listeners = new Set<() => void>();
let held: LabelSize = "76";
const stored = () => {
  try {
    return labelSize(localStorage.getItem(KEY) ?? held);
  } catch {
    return held; // no storage: the choice lasts until the page is closed
  }
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useLabelSize = () => useSyncExternalStore(subscribe, stored, (): LabelSize => "76");
export function saveLabelSize(size: LabelSize) {
  held = size;
  try {
    localStorage.setItem(KEY, size);
  } catch {
    // no storage: `held` keeps it
  }
  listeners.forEach((l) => l());
}

type Sticker = { label: string; lines: LabelBlock[]; count: string | null };
const MM = 96 / 25.4;
const SPARE = 0.5; // the printer may set a line a hair higher than the screen: that must not open a second page
const COUNT = "Etiket 1 dari 2";
const whole = (labels: readonly LabelText[], size: LabelSize): Sticker[] => labels.map((x) => {
  const { head, body } = labelBlocks(x, size);
  return { label: x.id, lines: [...head, ...body], count: null };
});

function measured(box: HTMLElement, labels: readonly LabelText[], size: LabelSize): { stickers: Sticker[]; tall: number } {
  const { h, pad } = LABEL_SIZES[size];
  const known = new Map<string, number>();
  const heightOf = (line: string, text: string) => {
    const at = `${line}|${text}`;
    const seen = known.get(at);
    if (seen !== undefined) return seen;
    const p = document.createElement("p");
    p.dataset.line = line;
    p.textContent = text;
    box.append(p);
    const v = p.getBoundingClientRect().height;
    p.remove();
    known.set(at, v);
    return v;
  };
  const height = (b: LabelBlock) => heightOf(b.kind, b.text);
  let tall = 0;
  const out = labels.flatMap((x) => {
    const { head, body } = labelBlocks(x, size);
    const top = head.reduce((n, b) => n + height(b), 0);
    const room = h === null ? Infinity : (h - 2 * pad - SPARE) * MM - top;
    const parts = stickers(body, height, room, heightOf("count", COUNT));
    tall = Math.max(tall, ...parts.map((p) => top + p.reduce((n, b) => n + height(b), 0)));
    return parts.map((p, i) => ({ label: x.id, lines: [...head, ...p], count: parts.length > 1 ? `Etiket ${i + 1} dari ${parts.length}` : null }));
  });
  return { stickers: out, tall: tall / MM + 2 * pad };
}

/** `preview`: draw them on the screen too, enlarged where the paper is small. `onCount`: how many papers come out of the printer. */
export function LabelStickers({ labels, preview = false, onCount }: { labels: readonly LabelText[]; preview?: boolean; onCount?: (n: number) => void }) {
  const size = useLabelSize();
  const { w, h, pad } = LABEL_SIZES[size];
  const box = useRef<HTMLDivElement>(null);
  const key = JSON.stringify([size, labels]);
  const [done, setDone] = useState<{ key: string; stickers: Sticker[]; tall: number } | null>(null);
  const tell = useRef(onCount);
  useEffect(() => {
    tell.current = onCount;
  });
  useEffect(() => {
    let off = false;
    const [paper, list] = JSON.parse(key) as [LabelSize, LabelText[]];
    void document.fonts.ready.then(() => {
      if (off || !box.current) return;
      const r = measured(box.current, list, paper);
      setDone({ key, ...r });
      tell.current?.(r.stickers.length);
    });
    return () => {
      off = true;
    };
  }, [key]);
  const now = done?.key === key ? done : null;
  // a roll is cut after each label, so its page is as long as the longest one
  const page = `@media print { @page { size: ${w}mm ${h ?? Math.ceil(now?.tall ?? 60)}mm; margin: 0; } }`;
  const zoom = h === null ? 1 : 1.6;
  return (
    <>
      <style>{page}</style>
      <div ref={box} aria-hidden="true" data-etiket={size} data-part="etiket-measure" style={{ width: `${(w - 2 * pad) * 0.985}mm` }} />
      <section aria-label="Etiket cetak" data-print="etiket" data-etiket={size} className={cn(preview ? "flex min-w-0 flex-wrap items-start gap-4" : "hidden print:block")}>
        {(now?.stickers ?? whole(labels, size)).map((s, i) => (
          <div key={`${s.label}-${i}`} data-part="etiket-frame" className={cn(preview && "overflow-hidden rounded-[4px] border border-border shadow-sm")} style={preview ? { width: `${w * zoom}mm`, height: h === null ? undefined : `${h * zoom}mm` } : undefined}>
            <article data-part="sticker" style={{ width: `${w}mm`, minHeight: h === null ? undefined : `${h - SPARE / 2}mm`, padding: `${pad}mm`, transform: preview && zoom !== 1 ? `scale(${zoom})` : undefined }}>
              {s.lines.map((b, n) => <p key={n} data-line={b.kind}>{b.text}</p>)}
              {s.count && <p data-line="count">{s.count}</p>}
            </article>
          </div>
        ))}
      </section>
    </>
  );
}
