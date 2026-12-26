// Kepatuhan detail (UX-58): one notice under the title (which features wait, who does the next step), the files with who made and
// uploaded them (checksum under Detail teknis), the decisions with approver and validity; Unggah Bukti and Tandai Disetujui for the
// roles that handle the item. Vendor items show status only; a reader who may not see the evidence is told who may.
import { FileText, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { PersonName } from "../../../../components/templates/person";
import { DetailPage } from "../../../../components/templates/templates";
import { Disclosure } from "../../../../components/ui/disclosure";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { AREA_LABEL, type Proposal, reviewReason } from "../../../../modules/compliance/compliance";
import { loadItem } from "../data";
import { DecideForm, SignForm, UploadForm } from "../forms";
import { hasSample } from "../samples";
import { badge, day as d, gateNames, nextStep, readers, validity } from "../wording";

export const metadata: Metadata = { title: "Detail Kepatuhan" };

const dt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const role = (r: string) => ROLE_LABEL[r as keyof typeof ROLE_LABEL] ?? r;
// "dr. Hendra (Penanggung Jawab)" beside "sebagai Penanggung Jawab Klinik": the bracket is the start of the role, so it is not drawn twice.
const by = (name: string, as: string) => {
  const inName = /\(([^)]+)\)$/.exec(name)?.[1];
  return <><PersonName name={name} role={inName && role(as).startsWith(inName) ? inName : role(as)} />{` sebagai ${role(as)}`}</>;
};
const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

// The same parts, in the same order, as the text that is signed (compliance_proposal_text, 0326).
// who would check such a text; the same words as compliance_proposal_text (0333)
const UNCHECKED = (area: string) => area === "legal" || area === "privacy" ? "Belum diperiksa advokat atau instansi." : area === "clinical" || area === "operations" ? "Belum diperiksa dokter, apoteker, atau instansi."
  : "Belum diperiksa akuntan, konsultan pajak, atau instansi.";

function ProposalText({ p, area }: { p: Proposal; area: string }) {
  const list = (title: string, items: string[]) => (
    <section key={title} className="grid min-w-0 gap-1">
      <h3 className="m-0 text-sm font-semibold">{title}</h3>
      <ul className="m-0 grid list-disc gap-1 pl-5 text-sm [overflow-wrap:anywhere]">{items.map((x) => <li key={x}>{x}</li>)}</ul>
    </section>
  );
  return (
    <div className="grid min-w-0 max-w-[80ch] gap-4">
      <p className={muted}>{`Versi ${p.version}, disusun ${d(p.researchedOn)}. Usulan ini hasil riset penyusun aplikasi. ${UNCHECKED(area)}`}</p>
      {list("Aturan yang dipakai", p.body.rule)}
      {list("Yang berubah di aplikasi", p.body.effect)}
      {list("Yang tetap tugas klinik", p.body.duties)}
      <Disclosure summary="Sumber, tingkat keyakinan, dan cara mengubah nanti">
        <div className="grid min-w-0 gap-4">
          {list("Sumber", p.body.sources)}
          {list("Tingkat keyakinan", [p.body.confidence])}
          {list("Cara mengubah nanti", [p.body.change])}
        </div>
      </Disclosure>
    </div>
  );
}

async function Body({ params }: { params: Promise<{ kewajiban: string }> }) {
  const { kewajiban } = await params;
  if (!/^[a-z][a-z0-9_]{2,60}$/.test(kewajiban)) notFound();
  const p = await loadItem(kewajiban);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <PermissionState title="Kepatuhan & Pendapat Ahli" object="register kepatuhan" page="/kepatuhan" role={p.role} />;
  if (p.kind === "not-found") notFound();
  const { row } = p;
  const latest = p.files[0];
  const proposal = p.proposal ?? null;
  const step = nextStep(row, proposal !== null, p.agreement);
  // the file in force is a signed proposal: a newer version or a new year asks for a second look, nothing closes by itself
  const review = row.status === "approved" ? reviewReason(latest, p.decisions[0]?.decidedAt, proposal?.version ?? null) : null;
  const signs = proposal !== null && row.mayAct && (review === "version" || row.status === "missing" || row.status === "rejected" || row.status === "revoked" || row.status === "expired" || (row.status === "submitted" && latest?.proposalVersion !== proposal.version));
  const valid = validity(row);
  const waiting = row.status === "missing" || row.status === "rejected" || row.status === "revoked" || (row.status === "expired" && !row.mayDecide); // no file for this reader to decide on
  // An approval covers the configuration of that day (0030, evidence_item_open): when that changed, the same file waits again.
  const again = row.status === "submitted" && p.decisions[0]?.decision === "approved" && p.decisions[0].fileId === row.latestFileId;
  const decides = row.mayAct && row.itemId && latest && row.latestFileId && (row.status === "approved" || (row.mayDecide && (row.status === "submitted" || row.status === "expired")));
  const nth = (fileId: string) => p.files.find((f) => f.id === fileId)?.version ?? "?";
  return (
    <DetailPage
      back={{ label: "Kepatuhan & Pendapat Ahli", href: "/kepatuhan" }}
      as="section"
      title={row.label}
      avatar={<ShieldCheck />}
      subtitle={`${AREA_LABEL[row.area]} · ${row.scope === "vendor" ? "kewajiban KlinikMu" : "kewajiban klinik"}`}
      status={badge(row)}
      meta={valid ?? undefined}
      sections={row.scope === "tenant" && row.mayRead ? [
        ...(proposal ? [{
          id: "usulan",
          label: "Usulan Aplikasi",
          content: (
            <div className="grid min-w-0 gap-6">
              <ProposalText p={proposal} area={row.area} />
              {signs && review === "version" && <p className="m-0 max-w-[80ch] text-sm">{`Yang berlaku sekarang versi ${latest?.proposalVersion}. Setelah versi ${proposal.version} ditandatangani, fitur ini berhenti sampai orang kedua mengaktifkannya.`}</p>}
              {signs && <SignForm key={`${proposal.version}:${p.decisions.length}`} obligationKey={row.obligationKey} version={proposal.version} ctx={p.ctx} prominent={waiting} />}
            </div>
          ),
        }] : []),
        {
          id: "berkas",
          label: "Bukti",
          content: (
            <div className="grid min-w-0 gap-4">
              {p.files.length === 0 ? <p className={muted}>Belum ada bukti.</p> : (
                <ol className="m-0 grid list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0">
                  {p.files.map((f, i) => (
                    <li key={f.id} className="flex min-w-0 items-start gap-3 px-[16px] py-3">
                      <FileText aria-hidden="true" className="mt-2.5 size-4 shrink-0 text-muted-foreground" />
                      <span className="grid min-w-0 flex-1 gap-0.5">
                        <span className="flex min-w-0 flex-wrap items-center gap-x-3">
                          <a href={`/kepatuhan/berkas/${f.id}`} className="inline-flex min-h-[var(--target)] min-w-0 items-center text-sm font-medium text-foreground no-underline underline-offset-2 hover:underline focus-visible:underline [overflow-wrap:anywhere]">Berkas {f.version}: {f.fileName}</a>
                          {i === 0 && p.files.length > 1 && <StatusBadge tone="neutral">Terbaru</StatusBadge>}
                        </span>
                        <span className={muted}>{f.proposalVersion ? `Usulan aplikasi versi ${f.proposalVersion}, ditandatangani ${f.expertName}, ${f.signerPosition}, ${d(f.documentDate)}` : `Disusun oleh ${f.expertName}, dokumen tanggal ${d(f.documentDate)}`}</span>
                        <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{f.proposalVersion ? "Dicatat oleh " : "Diunggah oleh "}{by(f.uploadedName, f.uploadedAs)}{`, ${dt.format(f.uploadedAt)} WIB · ${kb(f.sizeBytes)}`}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              {row.mayAct && row.status !== "approved" && hasSample(row.obligationKey) && (
                <p className={muted}>Belum punya dokumennya? <Link href={`/kepatuhan/${row.obligationKey}/contoh`} className="text-primary no-underline hover:underline">Cetak contoh naskah</Link>, lalu lengkapi dan tanda tangani.</p>
              )}
              {p.agreement && (
                <p className={muted}><Link href={`/kepatuhan/${row.obligationKey}/contoh`} className="text-primary no-underline hover:underline">Buka naskah KlinikMu</Link> untuk dicetak atau disimpan sebagai PDF.</p>
              )}
              {/* keyed on the decisions: "Bukti diunggah" does not stay beside a decision made after it */}
              {row.mayAct && <UploadForm key={p.decisions.length} obligationKey={row.obligationKey} ctx={p.ctx} prominent={waiting && !proposal} />}
              {p.files.length > 0 && (
                <Disclosure summary="Detail teknis">
                  <dl className="m-0 grid gap-2 text-xs text-muted-foreground">
                    {p.files.map((f) => (
                      <div key={f.id} className="grid min-w-0 gap-0.5">
                        <dt>{`Kode pemeriksaan berkas ${f.version} (SHA-256)`}</dt>
                        <dd className="m-0 font-mono [overflow-wrap:anywhere]">{f.sha256}</dd>
                      </div>
                    ))}
                  </dl>
                </Disclosure>
              )}
            </div>
          ),
        },
        {
          id: "keputusan",
          label: "Keputusan",
          side: true,
          content: (
            <div className="grid min-w-0 gap-4">
              {p.decisions.length === 0 ? <p className={muted}>Belum ada keputusan.</p> : (
                <ol className="m-0 grid list-none divide-y divide-border p-0">
                  {p.decisions.map((x, i) => (
                    <li key={i} className="grid min-w-0 gap-0.5 py-3 first:pt-0 last:pb-0">
                      <span className="text-sm font-medium">
                        {{ approved: "Disetujui", rejected: "Ditolak", revoked: "Dicabut" }[x.decision]} · berkas {nth(x.fileId)}
                        {/* the validity in force stands under the title */}
                        {x.validUntil && !(i === 0 && valid) ? ` · berlaku sampai ${d(x.validUntil)}` : ""}
                      </span>
                      {x.reason && <span className="text-sm [overflow-wrap:anywhere]">{`Alasan: ${x.reason}`}</span>}
                      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{by(x.decidedName, x.decidedAs)}{`, ${dt.format(x.decidedAt)} WIB`}</span>
                    </li>
                  ))}
                </ol>
              )}
              {/* keyed on the file: the answer to a decision does not stay beside a newer file */}
              {decides && <DecideForm key={row.latestFileId} obligationKey={row.obligationKey} itemId={row.itemId!} fileId={row.latestFileId!} approved={row.status === "approved"} seen={p.decisions.length} ctx={p.ctx} proposal={Boolean(latest?.proposalVersion)} again={review === "year" && row.mayDecide} />}
            </div>
          ),
        },
      ] : [{
        id: "berkas",
        label: "Bukti",
        content: <p className={muted}>{row.scope === "vendor" ? "Bukti ini diurus KlinikMu. Klinik hanya melihat statusnya." : `Berkas bukti dan keputusannya hanya dapat dilihat oleh ${readers(row.area)}.`}</p>,
      }]}
    >
      {/* why this evidence matters and what is next: a card of its own, 16 px under the head as between the cards */}
      <div className="mt-2 grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-[16px] empty:hidden min-[700px]:px-[24px] min-[700px]:py-[20px]">
      {step && row.gates.length > 0 ? <BlockedState reason={`Fitur ${gateNames(row.gates)} terkunci sampai bukti ini disetujui`} unblock={step} />
        : step ? <p className="m-0 text-sm">{`${step}.`}</p>
        : row.gates.length > 0 ? <p className="m-0 text-sm">{`Bukti ini diperlukan untuk fitur ${gateNames(row.gates)}.${p.others.length ? "" : " Semua bukti untuk fitur ini sudah disetujui."}`}</p>
        : null}
      {review && <p className="m-0 text-sm" role="status">{review === "version" ? "Aplikasi punya usulan versi baru untuk aturan ini. Baca dan tanda tangani bila cocok; yang lama tetap berlaku sampai itu." : "Sudah ganti tahun. Baca lagi usulan ini dan pastikan masih berlaku. Fiturnya tetap terbuka."}</p>}
      {again && <p className="m-0 text-sm">Berkas ini pernah disetujui, tetapi pengaturan yang disetujui sudah berubah. Karena itu perlu disetujui lagi.</p>}
      {row.gates.length === 0 && <p className={muted}>Tidak ada fitur yang terkunci karena bukti ini.</p>}
      {p.others.length > 0 && (
        <div className="grid min-w-0 text-sm">
          <p className="m-0">Bukti lain yang juga harus disetujui sebelum fitur ini terbuka:</p>
          <ul className="m-0 flex min-w-0 list-none flex-wrap gap-x-5 p-0">
            {p.others.map((o) => <li key={o.key} className="min-w-0"><Link href={`/kepatuhan/${o.key}`} className="inline-flex min-h-[var(--target)] items-center font-medium text-primary no-underline hover:underline [overflow-wrap:anywhere]">{o.label}</Link></li>)}
          </ul>
        </div>
      )}
      </div>
    </DetailPage>
  );
}

export default function KepatuhanDetailPage({ params }: { params: Promise<{ kewajiban: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
