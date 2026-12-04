// One letter (19:92, PR-74; T-058). Draft: the author edits it and signs it with the TOTP step-up (D-04, DEC-138). Signed: locked,
// the current version, the version history and reasons, the correction form for the author (a new version within
// 48 h; later the letter never changes: 0169, Permenkes 24/2022 Pasal 30(6)), and the PDF.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { loadLetter } from "../../data";
import { LetterBodyForm, SignLetter } from "../../forms";
import { LETTER_TYPE_LABEL } from "../../labels";

export const metadata: Metadata = { title: "Surat — Clinic Dashboard" };

const when = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso));
const card = "grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const muted = "m-0 text-sm text-muted-foreground";

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadLetter(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || d.kind === "no-branch") return <PermissionState object="surat" />;
  if (d.kind === "not-found") notFound();
  const l = d.letter;
  const signed = l.state === "signed";
  return (
    <>
      <Link href="/templat/surat" className="inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center justify-self-start text-[var(--tint)] no-underline">‹ Surat</Link>
      <PageTitle title={l.patient_name} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-semibold">{`${l.patient_mrn} · ${LETTER_TYPE_LABEL[l.letter_type]}`}</span>
        <StatusBadge tone={signed ? "locked" : "neutral"}>{signed ? `Ditandatangani · versi ${l.versions[0]?.version ?? 1}` : "Draf"}</StatusBadge>
        {l.pending_correction && <StatusBadge tone="warning">Koreksi lama menunggu keputusan</StatusBadge>}
      </div>
      <p className={muted}>{`${l.branch_name} · ${l.author_name} · ${l.template_name}${l.signed_at ? ` · ditandatangani ${when(l.signed_at)}` : ""}`}</p>
      {(signed || !l.own) && (
        <section aria-label="Isi surat" className={card}>
          <pre className="m-0 min-w-0 whitespace-pre-wrap font-sans [overflow-wrap:anywhere]">{l.body}</pre>
          {signed && <a href={`/templat/surat/${l.id}/pdf`} className="inline-flex min-h-[44px] items-center font-semibold text-[var(--tint)]">Unduh PDF</a>}
        </section>
      )}
      {!signed && l.own && (
        <section aria-label="Draf surat" className={card}>
          <LetterBodyForm ctx={d.ctx} letter={l.id} body={l.body} mode="draft" />
          <SignLetter ctx={d.ctx} letter={l.id} />
        </section>
      )}
      {signed && l.own && !l.pending_correction && (
        <section aria-label="Koreksi" className={card}>
          <h2 className="m-0 text-base font-semibold text-foreground">Koreksi</h2>
          {l.correctable_direct ? (
            <>
              <p className={muted}>Dalam 2×24 jam sejak ditandatangani, koreksi disimpan sebagai versi baru; versi lama tetap tersimpan.</p>
              <LetterBodyForm ctx={d.ctx} letter={l.id} body={l.body} mode="correct" />
            </>
          ) : (
            <p className={muted}>Sudah lewat 2×24 jam sejak ditandatangani, jadi isi surat tidak dapat diubah (Permenkes 24/2022 Pasal 30). Bila ada kekeliruan, tambahkan adendum pada rekam medis kunjungannya.</p>
          )}
        </section>
      )}
      {l.versions.length > 0 && (
        <section aria-label="Riwayat versi" className={card}>
          <h2 className="m-0 text-base font-semibold text-foreground">Riwayat versi</h2>
          <ol className="m-0 grid min-w-0 list-none gap-2 p-0">
            {l.versions.map((v) => (
              <li key={v.id} className="grid min-w-0 content-start gap-1">
                <span className="font-semibold">{`Versi ${v.version} · ${v.kind === "original" ? "asli" : `koreksi${v.approved ? " (disetujui)" : ""}`}`}</span>
                <span className={muted}>{when(v.created_at)}</span>
                {v.reason && <span className="[overflow-wrap:anywhere]">{`Alasan: ${v.reason}`}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}

export default function SuratDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
