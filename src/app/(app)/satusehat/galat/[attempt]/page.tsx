// SATUSEHAT error answer (UX-23 "Lihat Kode", DATA-40; T-102 increment 3): one rejected send in plain words. Which visit, data and time; per
// issue the part, the cause and what to do; Buka Kunjungan and Kirim Ulang; the provider's own answer closed under "Detail teknis". Clinical
// class: the facility head only; each opening is audited as a clinical read. The answer is shown as text, never interpreted as HTML.
import { FileWarning, Stethoscope, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage, ListPage, PageTitle } from "../../../../../components/templates/templates";
import { Disclosure } from "../../../../../components/ui/disclosure";
import { LoadingList } from "../../../../../components/ui/states";
import { loadAnswer } from "../../data";
import { ResendForm } from "../../forms";
import { issuesOf, LINK, noResend, resendable, TONE, TYPE, when } from "../../labels";

export const metadata: Metadata = { title: "Jawaban SATUSEHAT — Clinic Dashboard" };
const TITLE = "Jawaban SATUSEHAT";
const back = { label: "SATUSEHAT", href: "/satusehat" };
const facts = "m-0 grid min-w-0 gap-x-4 gap-y-3 text-sm min-[700px]:grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))]";
const fact = (label: string, value: React.ReactNode) => (
  <div className="grid min-w-0 content-start gap-0.5"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="m-0 [overflow-wrap:anywhere]">{value}</dd></div>
);

async function Body({ params }: { params: Promise<{ attempt: string }> }) {
  const { attempt } = await params;
  const r = await loadAnswer(attempt);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} back={back} state={{ kind: "permission", object: "jawaban SATUSEHAT", roles: ["facility_head"], role: r.role }} />;
  if (r.kind === "missing") return (
    <ListPage as="section" title={TITLE} back={back} state={{ kind: "empty", message: "Jawaban ini tidak ditemukan. Mungkin alamatnya salah atau datanya milik cabang lain.", action: "Buka SATUSEHAT", actionHref: back.href }} />
  );
  const { d, ctx } = r;
  const type = TYPE[d.type] ?? d.type;
  const visit = d.patient_name ?? "Kunjungan";
  // What to do ends in Kirim Ulang, so it stands only where that works; otherwise the reasons and why nothing is asked here.
  const can = !!d.status && resendable(d.status, d.reason);
  const issues = can ? "Yang perlu diperbaiki" : "Alasan penolakan";
  return (
    <DetailPage as="section" title={TITLE} back={back} subtitle={`Data ${type.toLowerCase()} ditolak oleh SATUSEHAT.`}
      status={d.status ? { tone: TONE[d.status] ?? "neutral", label: LINK[d.status] ?? d.status } : undefined}
      avatar={<FileWarning />}
      facts={[["Pasien", d.patient_name ?? "Tidak diketahui"], ["Kunjungan ditandatangani", d.visit_at ? when(d.visit_at) : "Tidak diketahui"], ["Jenis data", type], ["Ditolak pada", when(d.at)]]}
      secondary={[{ label: "Buka Kunjungan", href: `/pemeriksaan/${d.visit_id}`, icon: <Stethoscope /> }, ...(d.patient_id ? [{ label: "Buka Profil Pasien", href: `/pasien/${d.patient_id}`, icon: <UserRound /> }] : [])]}
      sections={[
        { id: "perbaikan", label: issues, content: (
          <div className="grid min-w-0 gap-4">
            <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0" aria-label={issues}>
              {issuesOf(d.body, d.error_code, d.error_path).map((x) => (
                <li key={`${x.part}${x.cause}`} className="min-w-0 py-3 first:pt-0 last:pb-0">
                  <dl className={facts}>{x.part && fact("Bagian", x.part)}{fact("Penyebab", x.cause)}{can && fact("Yang perlu dilakukan", x.todo === "Hubungi dukungan."
                    ? <Link href="/saya/bantuan" className="inline-flex min-h-[var(--target)] items-center font-medium text-primary no-underline hover:underline">Hubungi dukungan.</Link> : x.todo)}</dl>
                </li>
              ))}
            </ul>
            {can && !d.latest && <p role="status" className="m-0 text-sm text-muted-foreground">Ada jawaban yang lebih baru untuk data ini. Lihat jawaban itu di halaman SATUSEHAT sebelum mengirim ulang.</p>}
            {can
              ? <ResendForm ctx={ctx} cabang={d.branch_id} visit={d.visit_id} label={visit} />
              : <p className="m-0 text-sm text-muted-foreground">{noResend(d.status)}</p>}
          </div>
        ) },
        { id: "teknis", label: "Untuk dukungan", content: (
          <Disclosure summary="Detail teknis">
            <div className="grid min-w-0 gap-2 pt-1">
              <p className="m-0 text-xs text-muted-foreground">Data klinis. Jangan disalin ke pesan atau catatan lain.</p>
              <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{[d.http_status && `HTTP ${d.http_status}`, d.error_code && `Kode ${d.error_code}`, d.error_path && `Bagian ${d.error_path}`].filter(Boolean).join(" · ")}</p>
              <pre tabIndex={0} className="m-0 max-h-[60vh] min-w-0 overflow-auto whitespace-pre-wrap rounded-[var(--radius-field)] bg-[var(--bg-grouped)] p-3 text-xs [overflow-wrap:anywhere]">{JSON.stringify(d.body, null, 2)}</pre>
            </div>
          </Disclosure>
        ) },
      ]} />
  );
}

export default function SatusehatErrorPage({ params }: { params: Promise<{ attempt: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={back} /><LoadingList rows={3} /></>}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
