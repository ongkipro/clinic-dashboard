// Katalog item detail (UX-25, PR-41): the active version, the clinical change waiting for review
// (with Tarik Ajuan for its requester and a link to Persetujuan for reviewers), and the version
// history. Clinical content only for the DEC-046 (2) roles; every member sees the commercial part.
import type { Metadata } from "next";
import { Boxes, ListChecks, Pencil } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage, type DetailPageProps } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import type { VersionRow } from "../../../../modules/catalog/catalog";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { packageTerms } from "../../../../modules/packages/terms";
import { PhotoForm } from "../../_foto/photo-form";
import { SaleForm } from "../../layanan/paket/forms";
import { CONTENT_EDITORS, loadItem } from "../data";
import { WithdrawPending } from "../forms";
import { BranchPriceTab } from "../harga-cabang/summary";
import { KIND_LABEL, rupiah, SCOPE_LABEL, TAX_LABEL } from "../labels";
import { Facts } from "../../../../components/templates/facts";
import { KIND_ICON, RefusedPage, VersionList } from "../page-parts";

export const metadata: Metadata = { title: "Item Katalog" };
const STOCK_ADDERS = new Set(["pharmacist", "purchasing", "admin_pusat"]); // stock_context can_edit_items
const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const dayFmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });

function Clinical({ v }: { v: VersionRow }) {
  return (
    <Facts rows={[
      ["Indikasi", v.indications ?? "Belum diisi"],
      ["Kontraindikasi", v.contraindications ?? "Belum diisi"],
      ["Teks persetujuan (dicetak di lembar persetujuan)", v.consentTemplate ?? "Memakai teks standar"],
      ["Delegasi", v.delegation ?? "Belum diisi"],
    ]} />
  );
}

// T-034: which review a pending version waits for (unknown to roles that read no versions).
function reviewLabel(v: VersionRow | undefined): string {
  if (!v) return "Menunggu review";
  return v.approvalId && v.materialsApprovalId ? "Menunggu review klinis & BHP" : v.approvalId ? "Menunggu review klinis" : "Menunggu review BHP";
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = await loadItem(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <RefusedPage title="Produk & Bahan" object="katalog" page="/katalog" />;
  if (p.kind === "not-found") notFound();
  const c = p.commercial;
  const activeV = p.versions.find((v) => v.state === "active");
  const pending = p.versions.find((v) => v.state === "pending_review");
  const title = c?.name ?? pending?.name ?? p.versions[0]?.name ?? p.item.code;
  const goods = p.item.kind === "product" || p.item.kind === "material"; // these have a photo (0636)
  const terms = packageTerms(c ?? { validityDays: null, minDpPct: null, installmentsAllowed: false }, p.defaults);
  const sections: DetailPageProps["sections"] = [
    {
      id: "umum",
      label: "Umum & harga",
      content: c ? (
        <Facts rows={[
          ["Harga normal", p.item.kind === "material" ? "Tidak dijual" : rupiah(c.normalPrice)], // the words of the list
          ...(p.item.kind === "material" ? [] : [["Pajak", TAX_LABEL[c.taxCategory]], ["Dasar pajak", c.taxBasis]] as [string, string][]),
          // Type-specific rows only (audit V2 P3): control and DP for services and packages, package terms for packages.
          ...(p.item.kind === "service" || p.item.kind === "package" ? [
            ["Kontrol gratis", c.controlCount ? `${c.controlCount} kali dalam ${c.controlValidityDays} hari` : "Tidak ada"],
            ["DP booking", c.bookingDpEnabled ? rupiah(c.bookingDpAmount ?? 0) : "Tidak"],
          ] as [string, string][] : []),
          ...(p.item.kind === "package" ? [
            ["Masa berlaku", terms.validity],
            ["DP minimal", terms.dpPct ? `${terms.dpPct}%${terms.dpRule}` : "Tidak ada"],
            ["Cicilan", terms.instalments],
          ] as [string, string][] : []),
          ["Komisi untuk", c.commissionScope.length ? c.commissionScope.map((s) => SCOPE_LABEL[s]).join(", ") : "Tidak ada"],
        ]} />
      ) : (
        <p className="m-0">
          {pending ? "Item ini belum bisa dijual sampai data klinisnya direview." : "Item ini belum bisa dijual: ajuan terakhir ditolak atau ditarik. Ubah lalu ajukan lagi."}
        </p>
      ),
    },
  ];
  // N12: what the package holds. Without contents the cashier cannot sell it, so the page says so and leads to Isi Paket.
  const empty = p.contents?.rows.length === 0;
  const fills = CONTENT_EDITORS.includes(p.role);
  if (p.contents) sections.push({
    id: "isi-paket",
    label: "Isi paket",
    content: (
      <div className="grid min-w-0 gap-3">
        {empty ? (
          <>
            <StatusBadge className="justify-self-start" tone="warning">Isi paket belum diatur</StatusBadge>
            <p className="m-0 text-sm text-muted-foreground">Paket ini belum bisa dijual di kasir. {fills ? "Pilih layanan dan jumlah sesinya di Isi Paket." : "Owner atau Admin Pusat mengatur isinya di Isi Paket."}</p>
          </>
        ) : <Facts rows={p.contents.rows.map((r) => [r.service ?? "Layanan", `${r.count} ${r.product ? "produk" : "sesi"}`])} />}
        {fills && <Button asChild variant={empty ? "default" : "outline"} size="sm" className="justify-self-start"><Link href={`/kasir/paket-saldo/isi-paket?versi=${p.contents.versionId}`} className="no-underline"><ListChecks />{empty ? "Atur Isi Paket" : "Buka Isi Paket"}</Link></Button>}
      </div>
    ),
  });
  if (c && p.item.kind === "package") sections.push({
    id: "penjualan",
    label: "Penjualan",
    side: true,
    content: (
      <div className="grid min-w-0 gap-3">
        <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {!p.stopped
            ? empty ? "Paket ini belum bisa dijual karena isinya belum diatur." : "Paket ini sedang dijual."
            : p.stopped.since && p.stopped.by_name && p.stopped.reason
              ? `Dihentikan ${dayFmt.format(new Date(p.stopped.since))} oleh ${p.stopped.by_name}: ${p.stopped.reason}`
              : "Paket ini tidak dijual."}
        </p>
        {p.canEdit && (
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            <SaleForm ctx={p.ctx} item={p.item.id} name={title} onSale={!p.stopped} />
          </div>
        )}
      </div>
    ),
  });
  if (c && (p.stocked !== undefined || (goods && p.stopped))) sections.push({
    id: "stok",
    label: "Stok",
    side: true,
    content: p.stocked ? (
      <div className="grid min-w-0 gap-3">
        {p.stopped && <p className="m-0 text-sm text-muted-foreground">Item ini dinonaktifkan di Master Item, jadi tidak ditawarkan.</p>}
        <Button asChild variant="outline" size="sm" className="justify-self-start"><Link href={`/stok/item/${p.stocked}`} className="no-underline"><Boxes />Lihat Stok</Link></Button>
      </div>
    ) : p.stocked === null ? (
      <div className="grid min-w-0 gap-3">
        <p className="m-0 text-sm text-muted-foreground">{`Stoknya belum dicatat, jadi belum bisa dipesan, diterima, atau diserahkan.${STOCK_ADDERS.has(p.role) ? "" : " Apoteker, Pembelian, atau Admin Pusat menambahkannya di Master Item."}`}</p>
        {STOCK_ADDERS.has(p.role) && <Button asChild variant="outline" size="sm" className="justify-self-start"><Link href={`/stok/item/baru?katalog=${p.item.id}`} className="no-underline"><Boxes />Catat Stoknya</Link></Button>}
      </div>
    ) : <p className="m-0 text-sm text-muted-foreground">Item ini dinonaktifkan di Master Item, jadi tidak ditawarkan.</p>,
  });
  if (goods && p.canEdit) sections.push({ id: "foto", label: "Foto", side: true, content: <div className="justify-self-start"><PhotoForm kind="item" id={p.item.id} name={title} file={p.photo} ctx={p.ctx} /></div> });
  if (p.prices) sections.push({ id: "harga-cabang", label: "Harga Cabang", side: true, content: <BranchPriceTab itemId={p.item.id} prices={p.prices} canEdit={p.role === "owner"} /> });
  // Audit V2 P2: consent and delegation are procedure attributes; a product or material shows Data klinis only when it has some.
  const procedure = p.item.kind === "service"; // a package takes them from the services in it
  const hasClinical = (v: VersionRow) => !!(v.indications || v.contraindications || v.consentTemplate || v.delegation);
  if (p.seesClinical && activeV && (procedure || hasClinical(activeV))) sections.push({ id: "klinis", label: "Data klinis", content: <Clinical v={activeV} /> });
  if (p.seesClinical && pending) {
    const mine = pending.createdBy === p.staffId;
    // T-034 (DEC-047 (2)): a pending version waits for the clinical review, the materials review, or both.
    const who = pending.approvalId && pending.materialsApprovalId ? "Penanggung Jawab Klinik dan Apoteker" : pending.approvalId ? "Penanggung Jawab Klinik" : "Apoteker";
    sections.unshift({
      id: "review",
      label: `Perubahan ${reviewLabel(pending).toLowerCase()}`,
      content: (
        <div className="grid min-w-0 gap-3">
          <p className="m-0">Diajukan {fmt.format(pending.createdAt)}: {pending.reason}. Data yang sekarang tetap berlaku sampai {who} menyetujui.</p>
          {pending.approvalId && <Clinical v={pending} />}
          <div className="flex min-w-0 flex-wrap items-start gap-2 empty:hidden">
            {(p.role === "facility_head" || p.role === "owner") && pending.approvalId && (
              <Button asChild variant="outline"><Link href={`/persetujuan/${pending.approvalId}`} className="no-underline">Buka di Persetujuan</Link></Button>
            )}
            {mine && p.openReview && <Button asChild variant="outline"><Link href={`/saya/permintaan/${p.openReview}`} className="no-underline">Lihat di Permintaan Saya</Link></Button>}
            {mine && p.openReview && <WithdrawPending ctx={p.ctx} itemId={p.item.id} approvalId={p.openReview} />}
          </div>
        </div>
      ),
    });
  } else if (c?.pendingReview) {
    sections.unshift({ id: "review", label: "Perubahan", content: <p className="m-0">Ada perubahan yang menunggu review klinis atau BHP. Harga dan data di bawah tetap berlaku.</p> });
  }
  if (p.seesClinical) {
    sections.push({ id: "versi", label: "Riwayat versi", side: true, content: <VersionList versions={p.versions} priced={p.item.kind !== "material"} /> });
  }
  return (
    <DetailPage
      back={{ label: "Produk & Bahan", href: "/katalog" }}
      title={title}
      avatar={KIND_ICON[p.item.kind]}
      picture={goods ? p.photo : undefined}
      subtitle={`${KIND_LABEL[p.item.kind]} · ${p.item.code}`}
      status={pending || c?.pendingReview ? { tone: "warning", label: reviewLabel(pending) } : p.stopped ? { tone: "locked", label: p.item.kind === "material" ? "Nonaktif" : "Tidak dijual" } : c && empty ? { tone: "warning", label: "Isi paket belum diatur" } : c ? { tone: "success", label: "Aktif" } : undefined}
      primaryAction={p.canEdit && !pending && !c?.pendingReview ? { label: "Ubah", icon: <Pencil />, href: p.item.kind === "service" ? `/layanan/${p.item.id}/ubah` : `/katalog/${p.item.id}/ubah` } : undefined}
      sections={sections}
    />
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat item" record />}>
      <Body params={params} />
    </Suspense>
  );
}
