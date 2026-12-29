"use client";
// Search of the console (Ctrl+K or ⌘K): the pages this person may open and the clinics, by name, branch code or another word for the page.
// Everything it knows came with the page (shell.tsx), so typing asks nothing of the server. A native <dialog>: focus trap, Escape and focus
// return are the browser's own, and no inline style is needed (SEC-21 CSP). The field keeps the focus; the arrow keys move the choice.
import { Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { SearchButton } from "../../../components/shell/frame";
import f from "../../../components/shell/shell.module.css";
import { COMMAND_FIELD, COMMAND_HEADING, COMMAND_INPUT, COMMAND_ROW } from "../../../components/ui/menu-styles";

export type Found = { key: string; href: string; label: string; note?: string; words: string; kind: "page" | "clinic"; icon: React.ReactNode };
const ID = "cari-konsol";
// Opened from inside the drawer: the dialog closes the drawer and the button with it, so the browser has nothing to give the focus back to.
let drawer: string | undefined;
const open = () => {
  const d = document.getElementById(ID) as HTMLDialogElement | null;
  if (!d || d.open) return;
  drawer = document.querySelector("[popover]:popover-open")?.id;
  d.showModal();
};
/** The focus goes to the button that opened the drawer. */
const giveBack = () => {
  if (drawer) document.querySelector<HTMLElement>(`[popovertarget="${drawer}"]:not([popovertargetaction])`)?.focus();
  drawer = undefined;
};

/** The field of the open sidebar, or the same in the header beside the rail and on a phone. */
export const ConsoleSearchButton = ({ place }: { place: "side" | "bar" }) => <SearchButton place={place} what="halaman atau klinik" onSearch={open} />;

const plain = (t: string) => t.toLocaleLowerCase("id-ID").normalize("NFD").replace(/\p{M}/gu, "");
const CLINICS = 8; // clinics shown at once; more letters bring the others

/** Every word typed must stand somewhere in the name, the codes or the other words. Without a word: all pages, no clinics. */
export function search(items: readonly Found[], text: string): Found[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return items.filter((x) => x.kind === "page");
  const hits = items.filter((x) => { const all = plain(`${x.label} ${x.words}`); return words.every((w) => all.includes(w)); });
  return [...hits.filter((x) => x.kind === "page"), ...hits.filter((x) => x.kind === "clinic").slice(0, CLINICS)];
}

export function ConsoleSearch({ items, clinics }: { items: Found[]; clinics: boolean }) {
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const router = useRouter();
  const box = useRef<HTMLDialogElement>(null);
  const list = useId();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      open();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  const rows = search(items, text);
  const here = Math.min(at, Math.max(rows.length - 1, 0));
  const go = (x: Found) => {
    box.current?.close();
    router.push(x.href);
  };
  const move = (to: number) => {
    setAt(to);
    document.getElementById(`${list}-${to}`)?.scrollIntoView({ block: "nearest" });
  };
  const part = (kind: Found["kind"], label: string) => {
    const some = rows.map((x, i) => ({ x, i })).filter((r) => r.x.kind === kind);
    if (some.length === 0) return null;
    return (
      <div role="group" aria-label={label} className="p-1">
        <p className={COMMAND_HEADING} aria-hidden="true">{label}</p>
        {some.map(({ x, i }) => (
          <div key={x.key} id={`${list}-${i}`} role="option" aria-selected={i === here} className={`${COMMAND_ROW} max-md:min-h-[44px] pointer-coarse:min-h-[44px]`} data-selected={i === here} onPointerMove={() => i !== here && setAt(i)} onClick={() => go(x)}>
            {x.icon}
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{x.label}</span>
            {x.note && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{x.note}</span>}
          </div>
        ))}
      </div>
    );
  };
  return (
    <dialog
      ref={box}
      id={ID}
      className={`${f.palette} overlay-menu`}
      aria-label="Cari halaman atau klinik"
      onClose={() => { setText(""); setAt(0); giveBack(); }}
      onClick={(e) => { if (e.target === box.current) box.current?.close(); }}
    >
      <div className="flex min-h-0 flex-col">
        <div className={`${COMMAND_FIELD} flex items-center gap-2 pr-[46px]`}>
          <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="text" data-slot="command-input" className={`${COMMAND_INPUT} min-h-12`} role="combobox" autoFocus autoComplete="off" spellCheck={false} placeholder="Nama halaman, klinik, atau kode cabang" aria-label="Cari halaman atau klinik"
            aria-expanded={rows.length > 0} aria-controls={list} aria-activedescendant={rows.length > 0 ? `${list}-${here}` : undefined} value={text}
            onChange={(e) => { setText(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (rows.length === 0 || e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown") { e.preventDefault(); move((here + 1) % rows.length); }
              else if (e.key === "ArrowUp") { e.preventDefault(); move((here - 1 + rows.length) % rows.length); }
              else if (e.key === "Enter") { e.preventDefault(); go(rows[here]); }
            }}
          />
          <button type="button" className={`${f.iconButton} ${f.paletteClose}`} aria-label="Tutup pencarian" onClick={() => box.current?.close()}><X aria-hidden="true" /></button>
        </div>
        <div id={list} role="listbox" aria-label="Hasil pencarian" className="min-h-0 overflow-y-auto">
          {part("page", "Halaman")}
          {part("clinic", "Klinik")}
        </div>
        <p role="status" className={rows.length === 0 ? "m-0 px-4 py-6 text-center text-sm [overflow-wrap:anywhere]" : "sr-only"}>
          {rows.length === 0 ? `Tidak ada halaman atau klinik untuk "${text.trim()}".${clinics ? "" : " Daftar klinik belum bisa dimuat."}` : ""}
        </p>
      </div>
    </dialog>
  );
}
