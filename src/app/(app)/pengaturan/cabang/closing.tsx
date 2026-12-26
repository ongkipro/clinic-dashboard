"use client";
// Tutup Cabang and the code of a branch (AU-people-settings-16, 0588). A last day first, or closing at once; what still has to be finished is listed with the page that finishes it.
import Link from "next/link";
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormRow, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet } from "../../../../components/ui/form-sheet";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { type CabangState, closingAction, codeAction } from "./actions";

export type LeftLine = { text: string; stops: boolean; href?: string };

export function CodeForm({ ctx, branch, code }: { ctx: RenderedContext; branch: string; code: string }) {
  const [s, act, pending] = useActionState<CabangState, FormData>(codeAction, {});
  return (
    <FormSheet label="Perbaiki kode cabang" note="Bisa diperbaiki selama belum ada tagihan, struk, atau halaman situs yang memakainya." button="Perbaiki" buttonLabel="Perbaiki kode cabang" answer={s}>
      {(_key, fresh) => (
        <form action={act} aria-label="Perbaiki kode cabang" className="grid min-w-0 gap-3" key={s.n ?? 0}>
          <ContextFields ctx={ctx} /><input type="hidden" name="branch" value={branch} />
          <Field label="Kode" error={fresh ? s.fields?.code : undefined} help="2 sampai 16 huruf atau angka">{(c) => <FormInput {...c} required maxLength={16} lock="uppercaseCode" name="code" defaultValue={(fresh && s.values?.code) || code} />}</Field>
          {fresh && <FormNotice answer={s} />}
          <ConfirmSubmit label="Simpan Kode" variant="default" pending={pending} ask={(f) => `Ganti kode ${code} menjadi ${String(f.get("code")).trim().toUpperCase()}?`} />
        </form>
      )}
    </FormSheet>
  );
}

function Step({ ctx, branch, step, act, children }: { ctx: RenderedContext; branch: string; step: string; act: (f: FormData) => void; children: React.ReactNode }) {
  return <form action={act} className="grid min-w-0 gap-3"><ContextFields ctx={ctx} /><input type="hidden" name="branch" value={branch} /><input type="hidden" name="step" value={step} />{children}</form>;
}

export function ClosingCard({ ctx, branch, name, today, lastDay, lastDayLabel, closed, only, left }: {
  ctx: RenderedContext; branch: string; name: string; today: string; lastDay: string | null; lastDayLabel: string | null; closed: string | null; only: boolean; left: LeftLine[];
}) {
  const [s, act, pending] = useActionState<CabangState, FormData>(closingAction, {});
  const stops = left.filter((l) => l.stops);
  const told = left.filter((l) => !l.stops);
  const list = (label: string, rows: LeftLine[]) => (
    <ul aria-label={label} className="m-0 grid list-none divide-y divide-border p-0">
      {rows.map((l) => (
        <li key={l.text} className="flex min-h-[var(--target)] min-w-0 items-center justify-between gap-3 text-sm">
          <span className="min-w-0 [overflow-wrap:anywhere]">{l.text}</span>
          {l.href && <Link href={l.href} prefetch={false} className="inline-flex min-h-[var(--target)] min-w-[var(--target)] shrink-0 items-center justify-end font-medium text-primary underline-offset-2 hover:underline" aria-label={`Lihat ${l.text}`}>Lihat</Link>}
        </li>
      ))}
    </ul>
  );
  if (closed) return (
    <FormSection title="Cabang Ditutup" description="Pasien, tagihan, rekam medis dan laporannya tetap tersimpan dan bisa dibuka.">
      <p className="m-0 text-sm">{closed}</p>
      <Step ctx={ctx} branch={branch} step="reopen" act={act}>
        <FormNotice answer={s} />
        <ConfirmSubmit key={s.n ?? 0} label="Buka Lagi" variant="outline" pending={pending} ask={`Buka lagi ${name}? Janji temu, kunjungan dan kas bisa dibuat lagi di cabang ini.`} />
      </Step>
    </FormSection>
  );
  if (only) return (
    <FormSection title="Tutup Cabang"><p className="m-0 text-sm text-muted-foreground">Ini satu-satunya cabang yang masih buka, jadi tidak bisa ditutup.</p><FormNotice answer={s} /></FormSection>
  );
  return (
    <FormSection title="Tutup Cabang" description="Untuk cabang yang berhenti beroperasi. Datanya tidak dihapus, dan cabang bisa dibuka lagi.">
      {lastDay ? (
        <FormRow label="Hari terakhir buka" help="Janji temu baru sesudah tanggal ini tidak bisa dibuat.">
          <div className="grid min-w-0 gap-2"><p className="m-0 text-sm font-medium">{lastDayLabel}</p>
            <Step ctx={ctx} branch={branch} step="keep" act={act}><div><Button type="submit" variant="ghost" aria-disabled={pending}>Batalkan Rencana Tutup</Button></div></Step></div>
        </FormRow>
      ) : (
        <Step ctx={ctx} branch={branch} step="plan" act={act}>
          <Field label="Hari terakhir buka" help="Sesudah tanggal ini janji temu baru tidak bisa dibuat. Janji yang sudah ada tidak berubah.">{(c) => <FormDatePicker {...c} name="last" min={today} defaultValue={s.values?.last ?? ""} />}</Field>
          <div><Button type="submit" variant="outline" aria-disabled={pending}>Simpan Hari Terakhir</Button></div>
        </Step>
      )}
      {stops.length > 0 && <div className="grid min-w-0 gap-1"><h3 className="m-0 text-sm font-medium">Selesaikan dulu sebelum ditutup</h3>{list("Selesaikan dulu sebelum ditutup", stops)}</div>}
      {told.length > 0 && <div className="grid min-w-0 gap-1"><h3 className="m-0 text-sm font-medium">Perlu diketahui</h3>{list("Perlu diketahui", told)}</div>}
      <FormNotice answer={s} />
      {stops.length === 0 && (
        <Step ctx={ctx} branch={branch} step="close" act={act}>
          <ConfirmSubmit key={s.n ?? 0} label="Tutup Cabang" pending={pending} ask={`Tutup ${name} sekarang? Sesudah ini tidak ada janji temu, kunjungan atau kas baru di cabang ini.`} />
        </Step>
      )}
    </FormSection>
  );
}
