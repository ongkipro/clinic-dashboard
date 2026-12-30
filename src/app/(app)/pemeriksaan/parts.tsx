"use client";
// The four parts of the examination sheet (AU-clinical-6), one shown at a time, each tab with one line of what is in it. Every part stays mounted, so
// text typed in one is still there after a look at another, and Simpan and Tanda Tangani reach it. The address carries the part (?bagian=).
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { cn } from "cn";
import { Button } from "../../../components/ui/button";
import { useUnsaved, useUnsavedRefusal } from "../../../components/ui/unsaved";
import { needsNewest } from "./labels";
import { LoadNewest } from "./load-newest";
import type { PartId } from "./part-ids";

export type SheetPart = { id: PartId; title: string; line: React.ReactNode; open?: boolean; locked?: boolean; node: React.ReactNode }; // `open`: something in it still has to be done; `locked`: its place only, `line` says when it opens

/** `sign`: the author's draft: the foot that stays in view. `form` is the SOAP form, `missing` what is still open. */
export function SheetParts({ parts, start, sign }: { parts: SheetPart[]; start: PartId; sign?: { form: string; missing: string[] } }) {
  const [at, setAt] = useState<PartId>(start);
  const root = useRef<HTMLDivElement>(null);
  const ready = parts.filter((p) => !p.locked);
  const now = ready.some((p) => p.id === at) ? at : ready[0].id;
  const show = (id: PartId, focus?: "tab") => {
    setAt(id);
    const u = new URL(window.location.href);
    u.searchParams.set("bagian", id);
    window.history.replaceState(null, "", u);
    if (focus) root.current?.querySelector<HTMLElement>(`#tab-${id}`)?.focus();
  };
  // Simpan is pressed from every part: a field the browser refuses may stand in a hidden part or a closed fold, where it could neither show nor focus it.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const reveal = (e: Event) => {
      const t = e.target as HTMLElement;
      const id = t.closest<HTMLElement>("[data-part]")?.dataset.part as PartId | undefined;
      const panel = id && el.querySelector<HTMLElement>(`[data-part="${id}"]`);
      if (id && panel?.hidden) flushSync(() => setAt(id));
      for (let d = t.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
    };
    el.addEventListener("invalid", reveal, true);
    return () => el.removeEventListener("invalid", reveal, true);
  }, []);
  const move = (e: React.KeyboardEvent) => {
    const i = ready.findIndex((p) => p.id === now);
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? ready.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    show(ready[(to + ready.length) % ready.length].id, "tab");
  };
  const toSign = () => {
    show("tanda-tangan");
    // after the part is on screen
    requestAnimationFrame(() => {
      const box = root.current?.querySelector<HTMLElement>('[data-part="tanda-tangan"]');
      box?.scrollIntoView({ block: "nearest" });
      box?.querySelector<HTMLElement>('input[name="totp_code"]')?.focus({ preventScroll: true });
    });
  };
  return (
    <div ref={root} className="@container grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
      <div role="tablist" aria-label="Bagian lembar pemeriksaan" onKeyDown={move}
        className="grid min-w-0 grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-group)] border border-border bg-border @min-[44em]:grid-cols-4">
        {parts.map((p) => (
          <button key={p.id} id={`tab-${p.id}`} type="button" role="tab" aria-selected={p.id === now} aria-disabled={p.locked || undefined} aria-controls={p.locked ? undefined : `bagian-${p.id}`} tabIndex={p.id === now ? 0 : -1} onClick={p.locked ? undefined : () => show(p.id)}
            className={cn("grid min-h-[56px] min-w-0 content-start gap-0.5 px-[14px] py-2.5 text-left transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
              p.id === now ? "bg-tint-select text-tint-ink" : p.locked ? "cursor-default bg-card text-muted-foreground" : "bg-card text-foreground hover:bg-accent")}>
            <span className="text-sm font-semibold">{p.title}</span>
            <span className={cn("text-xs [overflow-wrap:anywhere]", p.open ? "text-warning" : p.id === now ? "text-tint-ink" : "text-muted-foreground")}>{p.line}</span>
          </button>
        ))}
      </div>
      {ready.map((p) => (
        <div key={p.id} id={`bagian-${p.id}`} data-part={p.id} role="tabpanel" aria-labelledby={`tab-${p.id}`} hidden={p.id !== now} className={p.id === now ? "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4" : undefined}>
          {p.node}
        </div>
      ))}
      {sign && <Foot {...sign} here={now === "tanda-tangan"} onSign={toSign} />}
    </div>
  );
}

// In view, but on the part with the signature at the end of it, where it would cover the code and the button to sign: what is still missing, one Simpan for the whole examination, and the way to the signature.
function Foot({ form, missing, here, onSign }: { form: string; missing: string[]; here: boolean; onSign: () => void }) {
  const unsaved = useUnsaved(form);
  const refusal = useUnsavedRefusal(form);
  return (
    <div data-slot="sheet-foot" className={cn("flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2 border border-border bg-card px-[16px] py-3 print:hidden", here ? "rounded-[var(--radius-group)]" : "sticky bottom-0 z-10 rounded-t-[var(--radius-group)] shadow-[0_-4px_12px_rgb(0_0_0/0.04)] max-[699px]:bottom-[calc(60px+env(safe-area-inset-bottom))] [@media(max-height:480px)]:static")}>
      <p role="status" className={cn("m-0 min-w-0 flex-[1_1_16rem] text-sm [overflow-wrap:anywhere]", refusal ? "text-destructive" : unsaved ? "font-medium text-foreground" : "text-muted-foreground")}>
        {refusal ?? (unsaved ? "Ada perubahan yang belum disimpan." : missing.length > 0 ? `Belum lengkap: ${missing.join(", ")}.` : "Semua tersimpan. Siap ditandatangani.")}
      </p>
      {needsNewest(refusal) && <LoadNewest />}
      <Button type="submit" form={form} variant={unsaved ? "default" : "outline"} className="max-[699px]:flex-1">Simpan</Button>
      {!here && <Button type="button" variant={unsaved ? "outline" : "default"} onClick={onSign} className="max-[699px]:flex-1">Tanda Tangani</Button>}
    </div>
  );
}
