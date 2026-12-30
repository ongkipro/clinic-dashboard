// Master Layanan detail (UX-25, PR-88, T-034): the active version in four tabs (?tab=) that hold the 19 row's parts (Umum ·
// Durasi & Sumber Daya · Staf & Delegasi · Harga Cabang · Pajak · Resep BHP · Persetujuan Tindakan ·
// Aftercare · Situs · Booking Online), the change waiting for review (which review, Tarik Ajuan for its
// requester, Persetujuan for reviewers) and the version history. Harga Cabang shows the price per
// branch (T-035); Situs shows the service's public web field state and links to Situs Klinik (T-123). A pharmacist never sees unpublished
// clinical content here (DEC-047 (2)): RLS gives it no pending version; its review is in Persetujuan.
import type { Metadata } from "next";
import { Pencil } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { LoadingList } from "../../../../components/ui/states";
import { CATEGORY_LABEL, CATEGORY_NOTE, MODE_LABEL, notBookable, PROFESSION_LABEL, resourceLabel } from "../../../../modules/catalog/service/labels";
import { rupiah, SCOPE_LABEL, TAX_LABEL } from "../../katalog/labels";
import { Facts } from "../../../../components/templates/facts";
import { KIND_ICON, RefusedPage, VersionList } from "../../katalog/page-parts";
import { loadService, type Version } from "../data";
import { BranchPriceTab } from "../../katalog/harga-cabang/summary";
import { WithdrawReview } from "../forms";
import { IntervalSection } from "../interval-section";

export const metadata: Metadata = { title: "Layanan" };
const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const num = new Intl.NumberFormat("id-ID");
const minutes = (v: { prepMin: number | null; treatmentMin: number | null; bufferMin: number | null }) => (v.prepMin ?? 0) + (v.treatmentMin ?? 0) + (v.bufferMin ?? 0);
// The page's four parts (?tab=); each holds the 19 row's sections by their own names.
const TABS = [
  { id: "umum", label: "Umum", sections: ["review", "kurang", "umum", "durasi"] },
  { id: "harga", label: "Harga & Booking", sections: ["harga-cabang", "pajak", "booking-online", "situs"] },
  { id: "klinis", label: "Klinis", sections: ["staf", "bhp", "persetujuan-tindakan", "aftercare", "jarak"] },
  { id: "riwayat", label: "Riwayat", sections: ["versi"] },
];

const eligText = (v: Version, names: Record<string, string>) =>
  v.rows.eligibility.length
    ? v.rows.eligibility.map((e) => `${e.role ? PROFESSION_LABEL[e.role] ?? e.role : names[e.staffId!] ?? "Staf"}: ${MODE_LABEL[e.mode] ?? e.mode}`).join("\n")
    : "Belum ditetapkan";
const recipeText = (v: Version) =>
  (v.materialFormula as { material: string; qty: number; unit: string; stock_item_id?: string }[]).map((x) => `${x.material}: ${num.format(x.qty)} ${x.unit}${x.stock_item_id ? " (dari stok)" : ""}`).join("\n") || "Belum ada resep";
const resText = (v: Version, kind: "room" | "device") => v.rows.resources.filter((r) => r.kind === kind).map((r) => resourceLabel(r.kind, r.code) + (r.required ? "" : " (opsional)")).join(", ") || "Tidak ada";

const beforeText = (v: { beforeText: string | null; beforeDays: number | null }) => (v.beforeText ? `${v.beforeDays ? `Mulai ${v.beforeDays} hari sebelumnya. ` : ""}${v.beforeText}` : "Belum diisi");
function Clinical({ v, names }: { v: Version; names: Record<string, string> }) {
  return (
    <Facts rows={[
      ["Staf yang boleh", eligText(v, names)],
      ["Indikasi", v.indications ?? "Belum diisi"],
      ["Kontraindikasi", v.contraindications ?? "Belum diisi"],
      ["Teks persetujuan (dicetak di lembar persetujuan)", v.consentTemplate ?? "Memakai teks standar"],
      ["Catatan delegasi", v.delegation ?? "Belum diisi"],
      ["Sebelum tindakan", beforeText(v)],
      ["Aftercare", v.aftercareText ?? "Belum diisi"],
    ]} />
  );
}

const NOT_BOOKABLE = {
  staf: "Belum ada staf yang boleh melakukannya. Isi di Staf & Delegasi, lalu Penanggung Jawab Klinik memeriksanya.",
  diperiksa: "Staf yang boleh melakukannya sudah diajukan dan menunggu pemeriksaan Penanggung Jawab Klinik.",
  cabang: "Belum ditawarkan di cabang mana pun. Owner atau Admin Pusat mencentangnya di bagian Layanan setiap cabang.",
};

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const { tab } = await searchParams;
  const p = await loadService(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <RefusedPage title="Master Layanan" object="Master Layanan" page="/layanan" role={p.role} />;
  if (p.kind === "not-found") notFound();
  const c = p.commercial;
  const a = p.versions.find((v) => v.state === "active");
  const pending = p.versions.find((v) => v.state === "pending_review");
  const title = c?.name ?? pending?.name ?? p.versions[0]?.name ?? p.item.code;
  const yes = (b: boolean) => (b ? "Ya" : "Tidak");
  const situs = p.web === undefined ? (
    <p className="m-0">Data situs layanan ini diatur di Situs Klinik oleh Owner, Admin Pusat, Marketing atau Penanggung Jawab Klinik.</p>
  ) : (
    <div className="grid min-w-0 gap-3">
      {p.web ? (
        <Facts rows={[
          ["Alamat halaman", p.web.publicSlug],
          ["Tampil di situs", yes(p.web.published)],
          ["Harga ditampilkan", yes(p.web.publishPrice)],
          ["Review klinis", p.web.clinicalReviewCurrent ? "Terkini" : p.web.clinicalReviewedAt ? "Perlu ditinjau ulang" : "Belum ditinjau"],
        ]} />
      ) : <p className="m-0">Layanan ini belum punya data situs publik.</p>}
      <Button asChild variant="outline" size="sm" className="justify-self-start"><Link href="/situs" className="no-underline">Atur di Situs Klinik</Link></Button>
    </div>
  );
  const sections: { id: string; label: string; content: React.ReactNode; side?: boolean }[] = [];
  if (a && c) {
    const missing = notBookable({ performers: a.rows.eligibility.length, offeredAt: p.offeredAt });
    if (missing.length > 0) {
      sections.push({ id: "kurang", label: "Belum bisa dijadwalkan", content: (
        <ul className="m-0 grid list-none gap-3 p-0">
          {missing.map((m) => (
            <li key={m} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 flex-[1_1_16rem]">{NOT_BOOKABLE[m === "staf" && pending?.rows.eligibility.length ? "diperiksa" : m]}</span>
              <span className="flex flex-wrap gap-2 empty:hidden">
                {m === "staf" && p.canEdit && !pending && <Button asChild variant="outline" size="sm"><Link href={`/layanan/${p.item.id}/ubah`} className="no-underline">Isi Staf &amp; Delegasi</Link></Button>}
                {m === "cabang" && ["owner", "admin_pusat"].includes(p.role) && p.prices?.branches.map((b) => (
                  <Button key={b.id} asChild variant="outline" size="sm"><Link href={`/pengaturan/cabang/${b.id}?bagian=layanan`} className="no-underline">{b.name}</Link></Button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      ) });
    }
    sections.push(
      { id: "umum", label: "Umum", content: <Facts rows={[
        ["Kategori", a.category ? [CATEGORY_LABEL[a.category] ?? a.category, CATEGORY_NOTE[a.category]].filter(Boolean).join(". ") : "Belum dipilih"],
        ["Ditawarkan di", p.offeredAt.join(", ") || "Belum ada cabang"],
        ["Kontrol gratis", a.controlCount ? `${a.controlCount} kali dalam ${a.controlValidityDays} hari` : "Tidak ada"],
        ["Pengingat perawatan ulang", a.recallAfterDays ? `${a.recallAfterDays} hari setelah tindakan` : "Tidak aktif"],
        ["Komisi untuk", a.commissionScope.length ? a.commissionScope.map((s) => SCOPE_LABEL[s]).join(", ") : "Tidak ada"],
      ]} /> },
      { id: "durasi", label: "Durasi & Sumber Daya", side: true, content: <Facts rows={[
        ["Persiapan", `${a.prepMin ?? 0} menit`],
        ["Tindakan", `${a.treatmentMin ?? 0} menit`],
        ["Jeda setelahnya", `${a.bufferMin ?? 0} menit`],
        ["Ruang", resText(a, "room")],
        ["Alat", resText(a, "device")],
      ]} /> },
      { id: "staf", label: "Staf & Delegasi", content: <Facts rows={[["Staf yang boleh", eligText(a, p.staffNames)], ["Catatan delegasi", a.delegation ?? "Belum diisi"]]} /> },
      { id: "harga-cabang", label: "Harga Cabang", content: p.prices ? <BranchPriceTab itemId={p.item.id} prices={p.prices} canEdit={p.role === "owner"} /> : <p className="m-0">Harga per cabang tampil setelah layanan aktif.</p> },
      { id: "pajak", label: "Pajak", side: true, content: <Facts rows={[["Kategori", TAX_LABEL[a.taxCategory]], ["Dasar", a.taxBasis]]} /> },
      { id: "bhp", label: "Resep BHP", side: true, content: <Facts rows={[["Bahan per tindakan", recipeText(a)]]} /> },
      { id: "persetujuan-tindakan", label: "Persetujuan Tindakan", content: <Facts rows={[["Indikasi", a.indications ?? "Belum diisi"], ["Kontraindikasi", a.contraindications ?? "Belum diisi"], ["Teks persetujuan (dicetak di lembar persetujuan)", a.consentTemplate ?? "Memakai teks standar"]]} /> },
      { id: "aftercare", label: "Petunjuk untuk Pasien", content: <Facts rows={[["Sebelum tindakan", beforeText(a)], ["Setelah tindakan", a.aftercareText ?? "Belum diisi"]]} /> },
      { id: "jarak", label: "Jarak & Tindak Lanjut", content: <Suspense fallback={<LoadingList rows={1} label="Memuat jarak perawatan" />}><IntervalSection item={p.item.id} role={p.role} /></Suspense> },
      { id: "situs", label: "Situs", content: situs },
      { id: "booking-online", label: "Booking Online", side: true, content: <Facts rows={[["Booking online", a.onlineBookable ? "Ya" : "Tidak"], ["DP booking", a.bookingDpEnabled ? `${rupiah(a.bookingDpAmount ?? 0)}${a.bookingDpNewOnly ? ", hanya pasien baru" : ""}` : "Tidak"]]} /> },
    );
  } else if (c) {
    // A reader without clinical-content access (none of the Master Layanan roles today) sees the projection.
    sections.push({ id: "umum", label: "Umum", content: <Facts rows={[["Durasi", `${minutes(c)} menit`]]} /> });
  } else {
    sections.push({ id: "umum", label: "Umum", content: <p className="m-0">{pending ? "Layanan ini belum bisa dibooking atau dijual sampai reviewnya selesai." : "Layanan ini belum bisa dibooking atau dijual: ajuan terakhir ditolak atau ditarik. Ubah lalu ajukan lagi."}</p> });
  }
  if (pending) {
    const clinical = !!pending.approvalId;
    const materials = !!pending.materialsApprovalId;
    const who = clinical && materials ? "Penanggung Jawab Klinik dan Apoteker" : clinical ? "Penanggung Jawab Klinik" : "Apoteker";
    const mine = pending.createdBy === p.staffId;
    sections.push({
      id: "review",
      label: "Perubahan menunggu review",
      content: (
        <div className="grid min-w-0 gap-3">
          <p className="m-0">Diajukan {fmt.format(pending.createdAt)}: {pending.reason}. Menunggu review {who}. Data yang sekarang tetap berlaku sampai disetujui.</p>
          {clinical && <Clinical v={pending} names={p.staffNames} />}
          {materials && <Facts rows={[["Resep BHP diajukan", recipeText(pending)]]} />}
          <div className="flex min-w-0 flex-wrap items-start gap-2 empty:hidden">
            {(p.role === "facility_head" || p.role === "owner") && pending.approvalId && (
              <Button asChild variant="outline"><Link href={`/persetujuan/${pending.approvalId}`} className="no-underline">Buka review klinis di Persetujuan</Link></Button>
            )}
            {mine && p.openReview && <Button asChild variant="outline"><Link href={`/saya/permintaan/${p.openReview}`} className="no-underline">Lihat di Permintaan Saya</Link></Button>}
            {mine && p.openReview && <WithdrawReview ctx={p.ctx} itemId={p.item.id} approvalId={p.openReview} />}
          </div>
        </div>
      ),
    });
  } else if (c?.pendingReview) {
    sections.push({ id: "review", label: "Perubahan", content: <p className="m-0">Ada perubahan yang menunggu review. Data yang sekarang tetap berlaku sampai disetujui.</p> });
  }
  if (p.versions.length) {
    sections.push({ id: "versi", label: "Riwayat versi", content: <VersionList versions={p.versions} minutes={minutes} /> });
  }
  const tabs = TABS.map((t) => ({ ...t, shown: t.sections.flatMap((k) => sections.filter((x) => x.id === k)) })).filter((t) => t.shown.length > 0);
  const open = tabs.find((t) => t.id === tab) ?? tabs[0];
  const price = a?.normalPrice ?? c?.normalPrice;
  const timed = a ?? c;
  return (
    <DetailPage
      back={{ label: "Master Layanan", href: "/layanan" }}
      title={title}
      avatar={KIND_ICON.service}
      subtitle={`Layanan · ${p.item.code}`}
      facts={[
        ...(price === undefined ? [] : [["Harga normal", rupiah(price)] as [string, string]]),
        ...(timed ? [["Total durasi", `${minutes(timed)} menit`] as [string, string]] : []),
      ]}
      status={pending || c?.pendingReview ? { tone: "warning", label: "Menunggu review" } : c ? { tone: "success", label: "Aktif" } : undefined}
      primaryAction={p.canEdit && !pending && !c?.pendingReview ? { label: "Ubah", icon: <Pencil />, href: `/layanan/${p.item.id}/ubah` } : undefined}
      sections={open.shown}
    >
      {tabs.length > 1 && <LinkTabs as="nav" label="Bagian layanan" fold={false} items={tabs.map((t) => ({ label: t.label, href: t === tabs[0] ? `/layanan/${p.item.id}` : `/layanan/${p.item.id}?tab=${t.id}`, active: t === open }))} />}
    </DetailPage>
  );
}

export default function Page(props: Props) {
  return (
    <Suspense fallback={<LoadingList label="Memuat layanan" record />}>
      <Body {...props} />
    </Suspense>
  );
}
