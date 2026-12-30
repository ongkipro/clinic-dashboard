"use client";
// The patient search of Siap Ditagih (DECIDED-q-ux UX-9): the lists are complete on the page, so it only leaves the rows that match. Nothing is
// sent and no name reaches the address. Enter goes to the first row that is left; Escape empties the field.
import Link from "next/link";
import { createContext, useContext, useId, useRef, useState } from "react";
import { SearchInput } from "../../../components/ui/search-input";

const Typed = createContext("");
const fold = (t: string) => t.toLocaleLowerCase("id").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
/** Every typed word begins a word of the name, or is part of the record number (also without its zeros or dashes). */
export function isPatient(typed: string, of: string): boolean {
  const words = fold(of).split(/[^a-z0-9]+/);
  const plain = words.join("");
  return fold(typed).split(/[^a-z0-9]+/).filter(Boolean).every((t) => words.some((w) => w.startsWith(t)) || (/\d/.test(t) && plain.includes(t)));
}

export function FindPatient({ of, open, children }: { of: readonly string[]; /** Tagihan Terbuka */ open: string; children: React.ReactNode }) {
  const [q, setQ] = useState("");
  const id = useId();
  const lists = useRef<HTMLDivElement>(null);
  const left = q.trim() ? of.filter((x) => isPatient(q, x)).length : of.length;
  return (
    <Typed value={q.trim()}>
      {/* nothing to search in: no field, but what was typed before the last row left stays */}
      {(of.length > 0 || q !== "") && <div role="search" className="w-full min-w-0 min-[700px]:max-w-80">
        <label htmlFor={id} className="sr-only">Cari pasien di daftar ini</label>
        <SearchInput id={id} autoComplete="off" value={q} placeholder="Cari nama atau No. RM" onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQ("");
            else if (e.key === "Enter") {
              e.preventDefault();
              lists.current?.querySelector<HTMLElement>("li a[href]")?.focus();
            }
          }} />
      </div>}
      <p role="status" className={q.trim() ? "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]" : "sr-only"}>
        {!q.trim() ? "" : left > 0 ? `${left} baris cocok dengan "${q.trim()}".` : <>{`Tidak ada "${q.trim()}" di daftar ini. Mungkin tagihannya sudah terbit: `}<Link href={open} className="font-medium text-primary underline underline-offset-2">Tagihan Terbuka</Link>, atau sudah selesai: <a href="#cari-tagihan" className="font-medium text-primary underline underline-offset-2">Cari Tagihan</a></>}
      </p>
      <div ref={lists} className="contents">{children}</div>
    </Typed>
  );
}

/** One row, or a card with all its rows (`of` a list): drawn while it holds what was typed. */
export function Found({ of, children }: { of: string | readonly string[]; children: React.ReactNode }) {
  const q = useContext(Typed);
  return !q || [of].flat().some((x) => isPatient(q, x)) ? children : null;
}
