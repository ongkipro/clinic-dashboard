// One letter (19:92, PR-74; T-058). Draft: the author edits it and signs it with the TOTP step-up (D-04, DEC-138). Signed: locked,
// the current version, the version history and reasons, the correction form for the author (a new version within
// 48 h; later the letter never changes: 0169, Permenkes 24/2022 Pasal 30(6)), and the PDF.
import type { Metadata } from "next";
import { Download } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { DetailPage, ListPage } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { LETTER_TITLE, letterLines, letterSignature } from "../../../../../modules/documents/documents";
import { phoneHint, withPhone } from "../../../ruang/clinic-phone";
import { NO_BRANCH } from "../../../ruang/labels";
import { loadLetter } from "../../data";
import { LetterBodyForm, SignLetter } from "../../forms";
import { LETTER_TYPE_LABEL, when } from "../../labels";
import { LetterGaps } from "../../letter-gaps";

export const metadata: Metadata = { title: "Surat" };

const muted = "m-0 text-sm text-muted-foreground";

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadLetter(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Surat" object="surat" page="/templat/surat" role={d.role} />;
  if (d.kind === "no-branch") return <ListPage as="section" title="Surat" state={NO_BRANCH} />;
  if (d.kind === "not-found") notFound();
  const l = d.letter;
  const signed = l.state === "signed";
  const lines = signed ? letterLines(d.head, l.body) : null;
  const hint = signed ? phoneHint(d.head) : false;
  return (
    <DetailPage
      as="section"
      avatar
      title={l.patient_name}
      back={{ label: "Surat", href: "/templat/surat" }}
      status={signed ? { tone: "locked", label: `Ditandatangani · versi ${l.versions[0]?.version ?? 1}` } : { tone: "draft", label: "Draf" }}
      subtitle={`${l.patient_mrn} · ${LETTER_TYPE_LABEL[l.letter_type]}`}
      actionSlot={signed ? <PrintButton second>Cetak Surat</PrintButton> : undefined}
      secondary={signed ? [{ label: "Unduh PDF", href: `/templat/surat/${l.id}/pdf`, icon: <Download />, download: true }] : undefined}
      facts={[
        ["Dokter", l.author_name],
        ["Cabang", l.branch_name],
        ["Templat", l.template_name],
        ...(l.signed_at ? [["Ditandatangani", when(l.signed_at, l.timezone)] as [string, string]] : []),
      ]}
      sections={[
        !signed && l.own
          ? { id: "draf", label: "Draf surat", content: <div className="grid min-w-0 gap-3"><LetterGaps body={l.body} /><LetterBodyForm ctx={d.ctx} letter={l.id} body={l.body} version={l.updated_at} mode="draft" /></div> }
          : signed && lines
            ? {
                id: "isi",
                label: "Isi surat",
                bare: true,
                content: (
                  <div className="grid min-w-0 gap-2">
                    <PrintDocument
                      clinic={lines.clinic}
                      legal={lines.legal}
                      branch={lines.branch}
                      address={withPhone(lines.address, lines.phone)}
                      title={LETTER_TITLE[l.letter_type]}
                      printedBy={d.by}
                      printedAt={when(new Date().toISOString(), l.timezone)}
                    >
                      <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{l.body}</div>
                      <p className="mt-6">{letterSignature(l)}</p>
                    </PrintDocument>
                    {hint && <p className={`${muted} print:hidden`}>{hint}</p>}
                  </div>
                ),
              }
            : { id: "isi", label: "Isi surat", content: <pre className="m-0 min-w-0 whitespace-pre-wrap font-sans text-sm [overflow-wrap:anywhere]">{l.body}</pre> },
        ...(!signed && l.own ? [{ id: "tanda-tangan", label: "Tanda tangan", side: true, content: <SignLetter ctx={d.ctx} letter={l.id} /> }] : []),
        ...(signed && l.own && !l.pending_correction ? [{ id: "koreksi", label: "Koreksi", content: l.correctable_direct ? (
          <div className="grid min-w-0 gap-3">
            <p className={muted}>Dalam 2×24 jam sejak ditandatangani, koreksi disimpan sebagai versi baru; versi lama tetap tersimpan.</p>
            <LetterBodyForm ctx={d.ctx} letter={l.id} body={l.body} version={String(l.version ?? "")} mode="correct" />
          </div>
        ) : (
          <p className={muted}>Sudah lewat 2×24 jam sejak ditandatangani, jadi isi surat tidak dapat diubah (Permenkes 24/2022 Pasal 30). Bila ada kekeliruan, tambahkan adendum pada rekam medis kunjungannya.</p>
        ) }] : []),
        ...(l.versions.length > 0 ? [{ id: "riwayat", label: "Riwayat versi", side: true, content: (
          <ol className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {l.versions.map((v) => (
              <li key={v.id} className="grid min-w-0 content-start gap-0.5 py-3 text-sm first:pt-0 last:pb-0">
                <span className="font-medium">{`Versi ${v.version} · ${v.kind === "original" ? "asli" : `koreksi${v.approved ? " (disetujui)" : ""}`}`}</span>
                <span className="text-xs text-muted-foreground">{when(v.created_at, l.timezone)}</span>
                {v.reason && <span className="[overflow-wrap:anywhere]">{`Alasan: ${v.reason}`}</span>}
              </li>
            ))}
          </ol>
        ) }] : []),
      ]}
    >
      {l.pending_correction && <StatusBadge tone="warning" className="justify-self-start">Koreksi lama menunggu keputusan</StatusBadge>}
    </DetailPage>
  );
}

export default function SuratDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<LoadingList rows={4} record />}>
      <Body params={params} />
    </Suspense>
  );
}
