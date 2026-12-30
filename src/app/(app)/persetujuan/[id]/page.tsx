// Persetujuan detail (UX-26): requester, reason and impact; Setujui / Tolak only here and
// only for an approver who did not request it ("Anda pengaju, jadi tidak dapat menyetujui").
import type { Metadata } from "next";
import { cn } from "cn";
import { ClipboardCheck, ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { PersonCell } from "../../../../components/templates/person";
import { DetailPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { Role } from "../../../../auth/policy";
import { COUNT_CAUSES } from "../../../../modules/inventory/counts/counts";
import { APPROVAL_TYPES, rupiah } from "../../../../modules/approvals/inbox";
import type { Clinical, ReviewTarget } from "../../../../modules/catalog/catalog";
import type { ReviewBefore } from "../../../../modules/catalog/service/before-care";
import { CATEGORY_LABEL, MODE_LABEL, PROFESSION_LABEL } from "../../../../modules/catalog/service/labels";
import { type CorrectionView, loadDetail } from "../data";
import { DecideForm } from "../decide-form";
import { Pair, QueueBar, SubjectSection } from "./subject";

export const metadata: Metadata = { title: "Detail Persetujuan" };

const fmtAt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const fmt = { format: (d: Date) => `${fmtAt.format(d)} WIB` };
const OUT = cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline");
const STATE: Record<string, { tone: StatusTone; label: string }> = {
  pending: { tone: "warning", label: "Menunggu" },
  approved: { tone: "success", label: "Disetujui" },
  rejected: { tone: "danger", label: "Ditolak" },
  cancelled: { tone: "neutral", label: "Dibatalkan" },
};

function Fact({ label, value, num }: { label: string; value: string; num?: boolean }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`m-0 [overflow-wrap:anywhere]${num ? " tabular-nums" : ""}`}>{value}</dd>
    </div>
  );
}

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const { selesai } = await searchParams;
  const p = await loadDetail(id, typeof selesai === "string" ? selesai : undefined);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <PermissionState title="Persetujuan" object="persetujuan" page="/persetujuan" role={p.role} />;
  if (p.kind === "not-found") notFound();
  const d = p.detail;
  const role = (r: string | null) => (r ? (ROLE_LABEL[r as keyof typeof ROLE_LABEL] ?? r) : "");
  const owner = p.ctx.r === "owner";
  const approvers = APPROVAL_TYPES[d.type]?.approverRoles ?? d.approverRoles;
  const catalogAlt =
    (d.type === "catalog_clinical_review" || d.type === "catalog_materials_review") && approvers.includes(p.ctx.r as Role)
      ? ", atau tarik ajuan ini di halaman layanannya dan minta Manajer mengajukannya, supaya Anda yang memutuskan"
      : "";
  const nobodyUnblock = `Belum ada orang lain di klinik ini yang boleh memutuskan. ${owner ? "Undang" : "Minta Owner mengundang"} orang kedua sebagai ${approvers.map(role).join(" atau ")}${catalogAlt}`;
  const nobodyLink = owner ? { label: "Buka Staf", href: "/staf" } : undefined;
  const decision =
    d.blocked === "own-request" ? <BlockedState reason="Anda pengaju, jadi tidak dapat menyetujui" unblock={p.nobody ? nobodyUnblock : "Penyetuju lain di klinik ini yang memutuskan"} link={p.nobody ? nobodyLink : undefined} />
    : d.blocked === "own-transfer" ? <BlockedState reason="Anda mengirim atau menerima barang ini, jadi tidak dapat menyetujui" unblock={p.nobody ? nobodyUnblock : "Penyetuju lain di klinik ini yang memutuskan"} link={p.nobody ? nobodyLink : undefined} />
    : d.blocked === "not-approver" ? (
      <BlockedState reason="Jenis ini diputuskan peran lain" unblock={`${d.approverRoles.map(role).join(" atau ")} dapat memutuskannya`} />
    )
    : d.blocked === "decided" ? (
      <p className="m-0 text-muted-foreground">
        {STATE[d.state].label}
        {d.deciderName ? ` oleh ${d.deciderName}` : ""}
        {d.decidedAs ? ` sebagai ${role(d.decidedAs)}` : ""}
        {d.decidedAt ? ` · ${fmt.format(d.decidedAt)}` : ""}
        {d.decisionReason ? ` · ${d.decisionReason}` : ""}
      </p>
    )
    : p.counted ? <BlockedState reason="Anda ikut menghitung stok ini, jadi tidak dapat memutuskan" unblock="Owner atau Manajer lain di cabang ini yang memutuskan" />
    // HYG-AUDIT-55 (0169, Permenkes 24/2022 Pasal 30(6)): a late clinical correction is never applied; the database refuses
    // Setujui (0170: for every subject). A pending one from before is closed with Tolak; the doctor adds a signed addendum
    // instead. The type covers both subjects (record_correction and letter_correction), so this matches both. HYG-AUDIT-59:
    // Tolak is always offered, also when the content cannot be shown here (a letter correction, a request with no correction
    // behind it, another branch): rejecting applies nothing; for a record correction the database still requires a reader of
    // the record's branch (never decided blind, HYG-AUDIT-22) and says so.
    : d.type === "record_late_correction"
      ? <DecideForm key={d.id} id={d.id} ctx={p.ctx} rejectOnly={`Isi klinis yang sudah lewat 2×24 jam tidak dapat dikoreksi (Permenkes 24/2022 Pasal 30). Tolak permintaan ini; dokter menambahkan adendum bertanda tangan di Lembar Pemeriksaan.${p.correction?.kind === "unavailable" ? ` Isi koreksi tidak ditampilkan di sini; bila Tolak tidak diterima, buka sebagai Petugas Rekam Medis atau Penanggung Jawab Klinik${d.branchName ? ` di cabang ${d.branchName}` : ""}.` : ""}`} />
      : <DecideForm key={d.id} id={d.id} ctx={p.ctx} alone={d.alone} causes={p.causes.length > 0 ? { lines: p.causes, options: COUNT_CAUSES } : undefined} />;
  const amount = d.amountRupiah !== null ? rupiah(d.amountRupiah)
    : p.subject?.amount === null ? null : p.subject || p.catalog || p.correction ? p.subject?.amount ?? "Tanpa nilai uang" : "Tidak dapat ditampilkan";
  return (
    <DetailPage
      back={{ label: "Persetujuan", href: "/persetujuan" }}
      as="section"
      avatar={<ClipboardCheck />}
      title={d.typeLabel}
      subtitle={`Diajukan ${fmt.format(d.requestedAt)}`}
      status={STATE[d.state]}
      facts={[
        ["Pengaju", <PersonCell key="p" name={d.requesterName ?? "Staf"} role={role(d.requestedAs)} detail={role(d.requestedAs)} />],
        ...(d.branchName ? [["Cabang", d.branchName] as [string, string]] : []),
        ...(amount !== null ? [["Nilai", amount] as [string, string]] : []),
      ]}
      sections={[
        ...(p.catalog || (p.correction && !p.subject) ? [] : [{ id: "data", label: "Yang diputuskan", content: <SubjectSection v={p.subject} own={d.blocked === "own-request"} /> }]),
        // T-033 review round 1 (P1), T-034 (DEC-047): a catalog review names the item and shows what it
        // decides next to the active version: clinical text, aftercare and eligibility for the clinical
        // review; only the recipe for the materials review.
        ...(p.correction ? [{ id: "koreksi", label: "Isi koreksi", content: <CorrectionChange c={p.correction} /> }] : []),
        ...(p.catalog ? [{ id: "katalog", label: p.catalog.reviewType === "catalog_materials_review" ? "Perubahan resep BHP" : "Perubahan klinis katalog", content: <CatalogChange t={p.catalog} before={p.before} /> }] : []),
        {
          id: "permintaan",
          label: "Alasan dan akibat",
          content: (
            <dl className="m-0 grid gap-3">
              <Fact label="Alasan" value={d.reason ?? "Tanpa alasan tertulis"} />
              {p.subject && p.subject.impact.length > 0 && <Fact label="Akibat keputusan" value={p.subject.impact.join(" ")} />}
            </dl>
          ),
        },
        // At the right where there is room, and after everything it decides on a phone.
        { id: "keputusan", label: "Keputusan", content: decision, side: true },
      ]}
    >
      <QueueBar q={p.queue} decided={d.blocked === "decided"} />
    </DetailPage>
  );
}

// The correction field by field (19:95, PR-13): what the record says now (or said before an approved correction) and
// what the correction writes, with the sheet one tap away. Read through record_get (audited clinical read).
function CorrectionChange({ c }: { c: CorrectionView }) {
  if (c.kind === "unavailable") return <p className="m-0 text-muted-foreground">Isi koreksi hanya dapat dibaca petugas rekam medis atau penanggung jawab klinik di cabang kunjungannya.</p>;
  const [before, after] = c.applied ? ["Sebelum", "Sesudah"] : ["Sekarang", "Usulan koreksi"];
  return (
    <div className="grid min-w-0 gap-3">
      {c.rows.length === 0 ? <p className="m-0 text-muted-foreground">Koreksi ini tidak mengubah isi rekam medis.</p> : (
        <dl className="m-0 grid min-w-0 gap-3">
          {c.rows.map((r) => (
            <div key={r.label} className="grid min-w-0 gap-1 border-t border-border pt-3 first:border-t-0 first:pt-0">
              <dt className="font-medium text-foreground">{r.label}</dt>
              <dd className="m-0 grid min-w-0 gap-1 sm:grid-cols-2 sm:gap-3">
                <span className="grid min-w-0 gap-0.5"><span className="text-xs text-muted-foreground">{before}</span><span className="[overflow-wrap:anywhere]">{r.before}</span></span>
                <span className="grid min-w-0 gap-0.5"><span className="text-xs text-muted-foreground">{after}</span><span className="font-medium [overflow-wrap:anywhere]">{r.after}</span></span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      <Link href={`/pemeriksaan/${c.visitId}`} className={OUT}><ExternalLink aria-hidden="true" />Buka Lembar Pemeriksaan</Link>
    </div>
  );
}

const eligText = (c: Clinical | null) =>
  c && c.eligibility.length ? c.eligibility.map((e) => `${e.role ? PROFESSION_LABEL[e.role] ?? e.role : e.staffName ?? "Staf"}: ${MODE_LABEL[e.mode] ?? e.mode}`).join("; ") : null;
const formulaText = (f: unknown[] | null) =>
  f && f.length ? (f as { material: string; qty: number; unit: string; stock_item_id?: string }[]).map((x) => `${x.material} ${new Intl.NumberFormat("id-ID").format(x.qty)} ${x.unit}${x.stock_item_id ? " (dari stok)" : ""}`).join("; ") : null;

function Change({ label, next, now, hasActive }: { label: string; next: string | null; now: string | null; hasActive: boolean }) {
  if (!hasActive || (now ?? "") === (next ?? "")) return <Fact label={label} value={next ?? "Belum diisi"} />;
  return (
    <div className="grid min-w-0 gap-1.5">
      <dt className="font-medium text-foreground">{`${label} (berubah)`}</dt>
      <dd className="m-0"><Pair before={now ?? "Belum diisi"} after={next ?? "Belum diisi"} /></dd>
    </div>
  );
}

const beforeText = (text: string | null, days: number | null) => (text ? `${days ? `Mulai ${days} hari sebelumnya. ` : ""}${text}` : null);
function CatalogChange({ t, before }: { t: ReviewTarget; before: ReviewBefore | null }) {
  return (
    <div className="grid min-w-0 gap-3">
      <dl className="m-0 grid gap-3">
        <Fact label="Item" value={`${t.name} · ${t.code}${t.category ? ` · ${CATEGORY_LABEL[t.category] ?? t.category}` : ""}`} />
        {t.proposed
          ? <>
              {([["Indikasi", "indications"], ["Kontraindikasi", "contraindications"], ["Persetujuan tindakan", "consentTemplate"], ["Delegasi", "delegation"], ["Aftercare", "aftercareText"]] as const).map(([l, k]) => (
                <Change key={k} label={l} next={t.proposed![k]} now={t.active ? t.active[k] : null} hasActive={t.hasActive} />
              ))}
              {before && <Change label="Petunjuk sebelum tindakan" next={beforeText(before.text, before.days)} now={beforeText(before.active_text, before.active_days)} hasActive={t.hasActive} />}
              <Change label="Staf yang boleh" next={eligText(t.proposed)} now={eligText(t.active)} hasActive={t.hasActive} />
            </>
          : <Change label="Resep BHP" next={formulaText(t.formula)} now={formulaText(t.activeFormula)} hasActive={t.hasActive} />}
      </dl>
      {/* Review round 1 (Argon): services open in Master Layanan, other kinds in Katalog. A materials review links to a published
          item only: the pharmacist reads no unpublished item page (DEC-047 (2)). */}
      {t.proposed || t.hasActive ? (
        <Link href={t.kind === "service" ? `/layanan/${t.itemId}` : `/katalog/${t.itemId}`} className={OUT}>
          <ExternalLink aria-hidden="true" />
          {t.kind === "service" ? "Buka di Master Layanan" : "Buka item di Katalog"}
        </Link>
      ) : null}
    </div>
  );
}

export default function PersetujuanDetailPage(props: Props) {
  return (
    <Suspense fallback={<LoadingList rows={4} record />}>
      <Body {...props} />
    </Suspense>
  );
}
