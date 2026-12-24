"use client";
// Forms shared by the Jadwal pages (UX-5, PR-81, PR-83): Cari pasien, Tambah ke Daftar Tunggu and the actions of a waiting patient. Every
// write form posts its rendered context (HYG-009 B2-1) and a per-mount idempotency key (a retry of the same submit replays; a remount gets a
// new key). Booking and changing an appointment live in janji-forms.tsx.
import { cn } from "cn";
import { CalendarPlus, Ellipsis, Plus, Search, UserMinus } from "lucide-react";
import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { PersonCell } from "../../../components/templates/person";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "../../../components/ui/alert-dialog";
import { Button, buttonVariants } from "../../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../components/ui/dropdown-menu";
import { Field } from "../../../components/ui/field";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  type FindState, findPatientAction, type JadwalState, waitlistAddAction, waitlistOutcomeAction, waitlistRemoveAction,
} from "./actions";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";

const input = FIELD_INPUT;

// One idempotency key per mounted form (the form remounts after each answer via key={state.n}).
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

export const patientLine = (p: Patient) => [p.mrn, `lahir ${p.birthYear}`, p.maskedPhone].filter(Boolean).join(" · ");
export type Patient = { id: string; mrn: string; fullName: string; birthYear: number; maskedPhone: string | null };

// Cari pasien (FO, Central CS): on demand, POST only; at most 20 rows in the minimal projection.
export function FindPatient({ ctx, onPick, onQuery }: { ctx: RenderedContext; onPick: (p: Patient) => void; onQuery?: (q: string) => void }) {
  const [s, act, pending] = useActionState<FindState, FormData>(findPatientAction, {});
  const [q, setQ] = useState(""); // stays beside the answer, so a refused or empty search can be corrected
  return (
    <div className="grid min-w-0 gap-2">
      <form action={act} aria-label="Cari pasien" className="flex min-w-0 flex-wrap items-end gap-2">
        <ContextFields ctx={ctx} />
        <Field label="Cari pasien" className="flex-[1_1_12rem]">{(c) => <input {...c} className={input} name="q" value={q} onChange={(e) => { setQ(e.target.value); onQuery?.(e.target.value); }} autoComplete="off" placeholder="Nama, No. RM, atau HP" />}</Field>
        <Button type="submit" variant="outline" aria-disabled={pending}><Search aria-hidden="true" />Cari</Button>
        <FormNotice answer={s} className="basis-full" />
      </form>
      {s.matches && (s.matches.length === 0
        ? <p className="m-0">Tidak ada pasien yang cocok.</p>
        : (
          <ul aria-label="Hasil pencarian pasien" className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-lg border border-border p-0">
            {s.matches.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => onPick(m)} className="flex min-h-[var(--target)] w-full min-w-0 cursor-pointer px-3 py-2 text-left hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-pressed">
                  <PersonCell name={m.fullName} detail={patientLine(m)} />
                </button>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

// ── Daftar Tunggu (PR-81, T-099) ────────────────────────────────────────────────────────────────────────────────────────
// Tambah ke Daftar Tunggu (FO, Central CS), a sheet behind the page's main button: a patient from their search and a service of this branch.
// The other writers add one from Buat Janji.
export function WaitlistAdd({ ctx, branch, services }: { ctx: RenderedContext; branch: string; services: { itemId: string; name: string }[] }) {
  const [picked, setPicked] = useState<Patient | null>(null);
  const [item, setItem] = useState(""); // never a first service of the list: the desk would add the patient to a wrong one
  const [s, act] = useActionState<JadwalState, FormData>(waitlistAddAction, {});
  const [seen, setSeen] = useState(s);
  if (seen !== s) {
    setSeen(s);
    if (s.ok) { setPicked(null); setItem(""); } // the next one starts with a search
  }
  return (
    <FormSheet label="Tambah ke Daftar Tunggu" note="Cari pasiennya, lalu pilih layanan yang ditunggu." icon={<Plus aria-hidden="true" />} prominent answer={s}>
      {(key, fresh) => (
        <div className="grid min-w-0 gap-4">
          {picked ? (
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
              <PersonCell name={picked.fullName} detail={patientLine(picked)} />
              <Button type="button" variant="outline" size="sm" onClick={() => setPicked(null)}>Ganti Pasien</Button>
            </div>
          ) : <FindPatient ctx={ctx} onPick={setPicked} />}
          {services.length === 0 ? <p className="m-0 text-sm">Cabang ini belum menawarkan layanan. Atur di Pengaturan › Cabang.</p> : picked && (
            <form action={act} aria-label="Tambah ke daftar tunggu" className="grid min-w-0 gap-3">
              <ContextFields ctx={ctx} />{key}
              <input type="hidden" name="branch" value={branch} /><input type="hidden" name="patient" value={picked.id} />
              <Field label="Layanan" error={s.fields?.item}>
                {(c) => (
                  <FormCombobox {...c} name="item" value={item} onChange={(e) => setItem(e.target.value)} searchPlaceholder="Cari layanan…">
                    <option value="" disabled>Pilih layanan</option>
                    {services.map((x) => <option key={x.itemId} value={x.itemId}>{x.name}</option>)}
                  </FormCombobox>
                )}
              </Field>
              {fresh && <FormNotice answer={s} />}
              <SheetButtons save="Masukkan ke Daftar Tunggu" />
            </form>
          )}
        </div>
      )}
    </FormSheet>
  );
}

// One entry's actions. A waiting patient: Buat Janji. An offered slot: Pasien setuju (with the patient's own booking of that service) or
// Pasien menolak (the entry waits again). Keluarkan is in the "..." menu and asks first.
export function WaitlistRowActions({ ctx, entry, label, offered, bookings, bookHref }: {
  ctx: RenderedContext; entry: string; label: string; offered: string | null; bookings: { id: string; label: string }[]; bookHref: string;
}) {
  const [o, actO, pO] = useActionState<JadwalState, FormData>(waitlistOutcomeAction, {});
  const [x, actX, pX] = useActionState<JadwalState, FormData>(waitlistRemoveAction, {});
  const [ask, setAsk] = useState<"" | "keluar" | "setuju">("");
  const more = useRef<HTMLButtonElement>(null);
  const agree = useRef<HTMLButtonElement>(null);
  const of = <span className="sr-only">{` ${label}`}</span>;
  const close = (open: boolean) => { if (!open) setAsk(""); };
  return (
    <div className="grid min-w-0 justify-items-end gap-2">
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        {offered ? (
          <>
            <form action={actO} key={`d${o.n ?? 0}`} aria-label={`Pasien menolak ${label}`}>
              <ContextFields ctx={ctx} /><Key /><input type="hidden" name="entry" value={entry} /><input type="hidden" name="offered" value={offered} />
              <Button type="submit" variant="ghost" size="sm" aria-disabled={pO}>Pasien menolak</Button>
            </form>
            <Button type="button" variant="outline" size="sm" ref={agree} onClick={() => setAsk("setuju")}>Pasien setuju</Button>
          </>
        ) : <Link href={bookHref} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Buat Janji{of}</Link>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={more} variant="ghost" size="icon-sm" aria-label={`Tindakan lain untuk ${label}`}><Ellipsis aria-hidden="true" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-40">
            {offered && <DropdownMenuItem asChild><Link href={bookHref} className="no-underline"><CalendarPlus aria-hidden="true" />Buat Janji{of}</Link></DropdownMenuItem>}
            <DropdownMenuItem variant="destructive" onSelect={() => setAsk("keluar")}><UserMinus aria-hidden="true" />Keluarkan</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {ask === "" && <><FormNotice answer={o} /><FormNotice answer={x} /></>}
      <AlertDialog open={ask === "setuju" && offered !== null} onOpenChange={close}>
        <AlertDialogContent onCloseAutoFocus={() => agree.current?.focus()}>
          <form action={actO} key={`s${o.n ?? 0}`} aria-label={`Pasien setuju ${label}`} className="grid min-w-0 gap-4">
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="entry" value={entry} /><input type="hidden" name="offered" value={offered ?? ""} />
            <AlertDialogHeader>
              <AlertDialogTitle>Pasien setuju</AlertDialogTitle>
              <AlertDialogDescription>{bookings.length === 0
                ? "Buat dulu janji untuk pasien ini di slot yang ditawarkan, lalu kembali ke sini untuk mencatat setuju."
                : `Pilih janji ${label} yang dibuat untuk slot ini.`}</AlertDialogDescription>
            </AlertDialogHeader>
            {bookings.length > 0 && (
              <Field label="Janji pasien untuk layanan ini">
                {(c) => (
                  <FormSelect {...c} name="booked" defaultValue={bookings[0].id}>
                    {bookings.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                  </FormSelect>
                )}
              </Field>
            )}
            <FormNotice answer={o} />
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              {bookings.length === 0
                ? <Button asChild><Link href={bookHref} className="no-underline">Buat Janji</Link></Button>
                : <Button type="submit" aria-disabled={pO}>Catat Setuju</Button>}
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={ask === "keluar"} onOpenChange={close}>
        <AlertDialogContent onCloseAutoFocus={() => more.current?.focus()}>
          <form action={actX} key={`x${x.n ?? 0}`} aria-label={`Keluarkan ${label}`} className="grid min-w-0 gap-4">
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="entry" value={entry} />
            <AlertDialogHeader>
              <AlertDialogTitle>Keluarkan dari daftar tunggu</AlertDialogTitle>
              <AlertDialogDescription>{`Keluarkan ${label} dari daftar tunggu? Pasien tidak akan ditawari slot lagi.`}</AlertDialogDescription>
            </AlertDialogHeader>
            <FormNotice answer={x} />
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <Button type="submit" variant="destructive" aria-disabled={pX}>Keluarkan</Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
