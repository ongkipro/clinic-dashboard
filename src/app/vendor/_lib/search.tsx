"use client";
// Search of the console (Ctrl+K or ⌘K): the pages this person may open and the clinics, by name, branch code or another word for the page.
// Everything it knows came with the page (shell.tsx), so typing asks nothing of the server. A native <dialog>: focus trap, Escape and focus
// return are the browser's own, and no inline style is needed (SEC-21 CSP). The field keeps the focus; the arrow keys move the choice.
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import s from "./console.module.css";

export type Found = { key: string; href: string; label: string; note?: string; words: string; kind: "page" | "clinic"; icon: React.ReactNode };
const ID = "cari-konsol";
const open = () => {
  const d = document.getElementById(ID) as HTMLDialogElement | null;
  if (d && !d.open) d.showModal();
};

export function SearchButton({ place }: { place: "side" | "bar" }) {
  return (
    <button type="button" className={place === "side" ? s.searchBtn : `${s.iconBtn} ${s.barSearch}`} aria-label="Cari halaman atau klinik" aria-haspopup="dialog" title="Cari halaman atau klinik" onClick={open}>
      <Search aria-hidden="true" />
      {place === "side" && (
        <>
          <span className={s.searchWord}>Cari...</span>
          <kbd className={s.kbd} aria-hidden="true">Ctrl K</kbd>
        </>
      )}
    </button>
  );
}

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
      <div role="group" aria-label={label}>
        <p className={s.searchGroup} aria-hidden="true">{label}</p>
        {some.map(({ x, i }) => (
          <div key={x.key} id={`${list}-${i}`} role="option" aria-selected={i === here} className={s.searchRow} data-highlighted={i === here || undefined} onPointerMove={() => i !== here && setAt(i)} onClick={() => go(x)}>
            {x.icon}
            <span className={s.searchLabel}>{x.label}</span>
            {x.note && <span className={s.searchNote}>{x.note}</span>}
          </div>
        ))}
      </div>
    );
  };
  return (
    <dialog
      ref={box}
      id={ID}
      className={s.searchBox}
      aria-label="Cari halaman atau klinik"
      onClose={() => { setText(""); setAt(0); }}
      onClick={(e) => { if (e.target === box.current) box.current?.close(); }}
    >
      <div className={s.searchInner}>
        <div className={s.searchField}>
          <Search aria-hidden="true" />
          <input
            type="text" data-slot="command-input" role="combobox" autoFocus autoComplete="off" spellCheck={false} placeholder="Nama halaman, klinik, atau kode cabang" aria-label="Cari halaman atau klinik"
            aria-expanded={rows.length > 0} aria-controls={list} aria-activedescendant={rows.length > 0 ? `${list}-${here}` : undefined} value={text}
            onChange={(e) => { setText(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (rows.length === 0 || e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown") { e.preventDefault(); move((here + 1) % rows.length); }
              else if (e.key === "ArrowUp") { e.preventDefault(); move((here - 1 + rows.length) % rows.length); }
              else if (e.key === "Enter") { e.preventDefault(); go(rows[here]); }
            }}
          />
          <button type="button" className={s.searchClose} onClick={() => box.current?.close()}>Tutup</button>
        </div>
        <div id={list} role="listbox" aria-label="Hasil pencarian" className={s.searchList}>
          {part("page", "Halaman")}
          {part("clinic", "Klinik")}
        </div>
        <p role="status" className={rows.length === 0 ? s.searchNone : "sr-only"}>
          {rows.length === 0 ? `Tidak ada halaman atau klinik untuk "${text.trim()}".${clinics ? "" : " Daftar klinik belum dapat dimuat."}` : ""}
        </p>
      </div>
    </dialog>
  );
}
