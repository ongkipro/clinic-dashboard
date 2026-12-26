"use client";
// Pasien in the command palette (PLAN 21, PR-76, NAV-2): one item searches the typed text on request (each search is counted and limited, so
// it never runs per keystroke), then the patients are links to their profile, and a bill or receipt number a link to it. The text goes in the POST body of a Server Action only. An answer
// belongs to the text it was asked for: after more typing the item is offered again.
import Link from "next/link";
import { startTransition, useEffect, useState } from "react";
import { ReceiptText, Search, UserPlus, UserRound } from "lucide-react";
import { type LeadHit, leadHitsAction } from "../../app/(app)/lead/search-action";
import { patientLine } from "../patients/label";
import { patientSearchAction, type PatientSearchState } from "../patients/search-action";
import { phoneHint } from "../../modules/patients/normalise";
import type { FoundBill } from "../../modules/patients/search/search";
import { CommandGroup, CommandItem } from "../ui/command";

// One row of the palette: pages, actions and patients.
export const HIT = "flex min-h-11 w-full items-center gap-2 px-2 py-2 text-sm text-foreground no-underline [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";
// The press reaches the item around the link too, and the item goes there: the link itself only opens a new tab (Ctrl, ⌘, Shift), so one
// press is one step in the history.
export const onHit = (e: React.MouseEvent) => (e.metaKey || e.ctrlKey || e.shiftKey ? e.stopPropagation() : e.preventDefault());
export const ASK = "patient-search";
const billHref = (b: FoundBill) => (b.kind === "receipt" ? `/kasir/struk/${b.id}` : `/kasir/${b.id}`);
export const wantsPatients = (q: string) => q.trim().length >= 2;

export function PatientHits({ q, onGo, onSelect }: { q: string; onGo: (href: string) => void; onSelect: (value: string) => void }) {
  const text = q.trim();
  const [asked, setAsked] = useState<{ q: string; answer?: PatientSearchState; leads?: LeadHit[] } | null>(null);
  const mine = asked?.q === text ? asked : null;
  // Enter now opens the first patient, not the first page of the list; only while the text is still the one that was asked for
  const bill = mine?.answer?.bill;
  const first = bill ? `bill-${bill.id}` : mine?.answer?.rows?.[0] && `patient-${mine.answer.rows[0].id}`;
  useEffect(() => {
    if (first) onSelect(first);
  }, [first, onSelect]);
  if (!wantsPatients(q)) return null;
  const ask = () => {
    if (mine && !mine.answer) return; // still searching this text
    setAsked({ q: text });
    startTransition(async () => {
      const f = new FormData();
      f.set("q", text);
      const answer = await patientSearchAction({}, f).catch((): PatientSearchState => ({ error: "Pencarian belum berhasil. Coba lagi." }));
      setAsked((a) => (a?.q === text ? { ...a, answer } : a));
    });
    // beside it, so a slow or refused one never holds the patients back
    startTransition(async () => {
      const leads = await leadHitsAction(text).catch((): LeadHit[] => []);
      setAsked((a) => (a?.q === text ? { ...a, leads } : a));
    });
  };
  const rows = mine?.answer?.rows;
  return (
    <>
    <CommandGroup heading="Pasien">
      {!rows && (
        <CommandItem value={ASK} onSelect={ask} className="p-0">
          <span className={HIT}>
            <Search aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{mine && !mine.answer ? "Mencari pasien…" : `Cari pasien “${text}”`}</span>
          </span>
        </CommandItem>
      )}
      {mine?.answer?.error && <p role="alert" className="m-0 px-2.5 py-2 text-sm text-destructive">{mine.answer.error}</p>}
      {bill && (
        <CommandItem value={`bill-${bill.id}`} onSelect={() => onGo(billHref(bill))} className="p-0">
          <Link href={billHref(bill)} prefetch={false} onClick={onHit} className={HIT}>
            <ReceiptText aria-hidden="true" />
            <span className="grid min-w-0 gap-0.5">
              <span className="[overflow-wrap:anywhere]">{bill.number}</span>
              <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{`${bill.kind === "receipt" ? "Buka struk" : "Buka tagihan"} · Rp${bill.total.toLocaleString("id-ID")}`}</span>
            </span>
          </Link>
        </CommandItem>
      )}
      {rows?.length === 0 && !bill && <p role="status" className="m-0 px-2.5 py-2 text-sm text-muted-foreground">{`Tidak ada pasien yang cocok.${phoneHint(text)}`}</p>}
      {rows?.map((p) => (
        <CommandItem key={p.id} value={`patient-${p.id}`} onSelect={() => onGo(`/pasien/${p.id}`)} className="p-0">
          <Link href={`/pasien/${p.id}`} prefetch={false} onClick={onHit} className={HIT}>
            <UserRound aria-hidden="true" />
            <span className="grid min-w-0 gap-0.5">
              <span className="[overflow-wrap:anywhere]">{p.fullName}</span>
              <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{patientLine(p)}</span>
            </span>
          </Link>
        </CommandItem>
      ))}
      {rows && rows.length > 0 && <p role="status" className="m-0 px-2.5 py-1.5 text-xs text-muted-foreground">
        {mine?.answer?.more ? "Masih ada hasil lain. Ketik lebih lengkap atau buka Daftar Pasien." : `${rows.length} pasien ditemukan.`}</p>}
    </CommandGroup>
    {!!mine?.leads?.length && (
      <CommandGroup heading="Lead">
        {mine.leads.map((x) => (
          <CommandItem key={x.id} value={`lead-${x.id}`} onSelect={() => onGo(`/lead/${x.id}`)} className="p-0">
            <Link href={`/lead/${x.id}`} prefetch={false} onClick={onHit} className={HIT}>
              <UserPlus aria-hidden="true" />
              <span className="grid min-w-0 gap-0.5"><span className="[overflow-wrap:anywhere]">{x.name}</span><span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{x.detail}</span></span>
            </Link>
          </CommandItem>
        ))}
      </CommandGroup>
    )}
    </>
  );
}
