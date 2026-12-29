"use client";
// A question or a short form about one thing, in a native <dialog>: it never opens inside a table cell and nothing on the page moves for it. Drawn by its
// caller only while it is asked, so what opens it may be a row of the "..." menu, which is closed by then. Escape closes it; the browser gives the focus back
// to where it was. `about`: the id of the sentence that describes it.
import { useId, useLayoutEffect, useRef } from "react";
import { SECTION_H2 } from "../../../components/ui/form-styles";

export function AskDialog({ title, about, onClose, children }: { title: string; about?: string; onClose: () => void; children: React.ReactNode }) {
  const id = useId();
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && !el.open) el.showModal();
    return () => el?.close(); // while it is still in the page: the browser then gives the focus back
  }, []);
  return (
    <dialog ref={box} aria-labelledby={id} aria-describedby={about} onClose={(e) => { if (!e.currentTarget.open) onClose(); }}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-6 text-left text-sm font-normal whitespace-normal text-foreground shadow-xl backdrop:bg-foreground/30">
      <div className="grid min-w-0 gap-4">
        <h2 id={id} className={`${SECTION_H2} [overflow-wrap:anywhere]`}>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
