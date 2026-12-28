// Kasir ▸ Buat Tagihan for a visit (UX-12): the confirmed selection as lines (editable quantities, removable), the
// branch prices now, then Terbitkan Tagihan (prices locked at issue). A visit that already has its tagihan shows it instead.
// Produk dan obat (P03, rulebook 26 and 27): what the visit chose or was prescribed, "tidak diambil", and the later bill for what the first one left out.
// Tindakan Tambahan (E1-05, PR-15, BILL-22): each approved addition not yet billed — Izinkan Mulai Sebelum Bayar (FO/cashier, manager:
// a collector named) and Buat Tagihan Tambahan (its own all-addition tagihan at the approved quantities).
import type { Metadata } from "next";
import { cn } from "cn";
import Link from "next/link";
import { Suspense } from "react";
import { activeZone } from "../../../active-zone";
import { FormColumns, FormSection } from "../../../../../components/templates/form-page";
import { ItemCell, PersonCell } from "../../../../../components/templates/person";
import { PageTitle } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { Disclosure } from "../../../../../components/ui/disclosure";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { PROFILE_READERS } from "../../../../../modules/patients/profile";
import { loadVisit } from "../../data";
import { IssueForm, ReleaseAdditionForm } from "../../forms";
import { card, Main, muted, NotOkState, wide } from "../../frame";
import { MARKERS, PAYERS, payState, RELEASERS, rp, when } from "../../labels";
import { FreeLines } from "../../free-lines";
import { PaidEarlierList } from "../../../paid-earlier";
import { SessionLines } from "../../session-lines";
import { firstRows, waitingRows } from "../../visit-lines";
import { MadeChoices } from "../../../pendampingan/made-choice";
import { VisitDeposit } from "../../dp/visit-deposit";
import { packageSale } from "../../visit-next";
import { RefillLine } from "../../refill-line";
import { VisitNextCard } from "../../visit-next-card";
import { PackageUses } from "../../package-uses";
import { LaterBills, StoppedProducts, VisitProducts } from "../../visit-products";

export const metadata: Metadata = { title: "Buat Tagihan · Kasir" };

async function Body({ params }: { params: Promise<{ visitId: string }> }) {
  const { visitId } = await params;
  const d = await loadVisit(visitId);
  const tz = await activeZone();
  if (d.kind !== "ok") return <NotOkState d={d} title="Tagihan Kunjungan" missing="Kunjungan tidak ditemukan di cabang ini." />;
  const v = d.v;
  const name = v.patient ? v.patient.name ?? "Pasien" : null;
  const st = d.issued ? payState(d.issued) : null;
  const owes = !!d.issued && d.issued.outstanding > 0 && !d.issued.void_pending && PAYERS.has(d.role);
  const more = !v.closed && PAYERS.has(d.role) ? d.additions.filter((a) => !a.invoice_line_id && !a.session && !a.free) : [];
  const branch = wide(d.role) ? v.branch_id : null;
  const pays = !v.closed && PAYERS.has(d.role);
  const inStock = <T extends { item_id: string }>(rows: T[]) => rows.map((r) => ({ ...r, stock: d.stock[r.item_id] ?? null })); // GF-1
  const waiting = pays ? inStock(waitingRows(v.products)) : [];
  const first = inStock(firstRows(v));
  // A medicine billed before the choice leaves nothing for a first bill: the page then shows that bill, not an empty form.
  const settled = !d.issued && !d.covered && first.length === 0 && v.later.length > 0;
  const rebill = pays ? v.rebill.filter((r) => r.price !== null) : [];
  const patient = v.patient?.id ?? null;
  // A package can pay this now: that comes first, and the bill without it stands folded under it.
  const usable = d.uses.some((u) => u.kind === "sell" || (u.kind === "reserve" && u.need === 0));
  // the treatments that Tindakan yang dipilih below can take back
  const undo = d.made && !d.made.fixed ? d.made.items.filter((i) => i.kind === "service" && i.state === "chosen").map((i) => i.name) : [];
  const bill = <IssueForm tz={tz} former={d.former} offers={d.offers} ctx={d.ctx} branch={branch} visit={v.visit_id} patient={patient} touchUps={d.touchUps} label="Buat tagihan kunjungan" initial={first} products
    undo={undo} packaged={Object.fromEntries(d.uses.flatMap((u) => (u.kind === "times" ? [[u.service, u.package]] : [])))} />;
  // nothing left to bill here: the bill stands beside the patient and the next step, not in one card under the other
  const quiet = (!!d.issued || settled || v.closed || !!d.covered || !PAYERS.has(d.role)) && waiting.length === 0 && more.length === 0 && rebill.length === 0;
  const next = d.next && PAYERS.has(d.role) && <VisitNextCard ctx={d.ctx} next={d.next} />;
  // whose bill this is, before anything else
  const who = (
    <section aria-label="Pasien" className={cn(card, !quiet && "min-[700px]:py-[16px]")}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        {v.patient && name
          ? <PersonCell name={name} detail={v.patient.mrn} href={(PROFILE_READERS as readonly string[]).includes(d.role) ? `/pasien/${v.patient.id}` : undefined} />
          : <span className="text-sm font-medium">Pasien</span>}
        {d.arrived && <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Datang ${when(d.arrived, tz)}`}</span>}
      </div>
      {pays && patient && <Suspense fallback={null}><RefillLine patient={patient} /></Suspense>}
    </section>
  );
  // An approved addition nobody billed yet. Once the first bill is paid it is what this page is for, so it stands before that bill; the list with who approved it stands below.
  const paid = !!d.issued && !owes;
  const extra = more.length > 0 && (
    <IssueForm tz={tz} former={d.former} offers={d.offers} ctx={d.ctx} branch={branch} visit={v.visit_id} patient={v.patient?.id ?? null} touchUps={d.touchUps} label="Buat tagihan tindakan tambahan" second={!d.issued || owes}
      initial={more.map((a) => ({ item_id: a.item_id, name: a.name, price: a.price, quantity: a.quantity, plan_item_id: a.plan_item_id }))} />
  );
  const parts = (
    <>
      <PackageUses tz={tz} ctx={d.ctx} uses={d.uses} />
      {paid && extra}
      {/* The tagihan first: a closed visit's bill is still what this page was opened for. */}
      {d.issued && st ? (
          <section aria-label="Tagihan kunjungan" className={card}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-4">
              <div className="grid min-w-0 gap-1">
                <h2 className="m-0 text-base font-semibold">{d.additions.some((a) => (a.invoice_id ? !a.paid : !a.session && !a.free)) ? "Tagihan pertama kunjungan ini" : "Kunjungan ini sudah ditagih."}</h2>
                <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="font-medium">{d.issued.number ?? "Tagihan"}</span>
                  <span className="tabular-nums">{rp(d.issued.total)}</span>
                  <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                  {owes && d.issued.outstanding < d.issued.total && <span className="tabular-nums text-muted-foreground">{`Sisa ${rp(d.issued.outstanding)}`}</span>}
                </p>
              </div>
              <Link href={`/kasir/${d.issued.id}`} className={`${buttonVariants({ variant: owes || (more.length === 0 && !d.additions.some((a) => a.invoice_id && !a.paid)) ? "default" : "outline" })} no-underline`}>
                {owes ? "Terima Pembayaran" : "Lihat Tagihan"}
              </Link>
            </div>
          </section>
        )
        : v.closed ? <BlockedState reason="Kunjungan sudah ditutup" unblock="Bila pasien datang lagi, catat kedatangannya di Hari Ini atau Antrean" />
        : !PAYERS.has(d.role) ? <BlockedState reason="Anda hanya dapat melihat" unblock="Tagihan diterbitkan oleh kasir, manajer, Keuangan, atau Owner" />
        : d.covered ? more.length + d.packages.length > 0 || v.products.some((p) => p.state === "unbilled") ? null : (
          <section aria-label="Tidak ada tagihan" className={card}>
            <h2 className="m-0 text-base font-semibold">Tidak ada yang perlu dibayar.</h2>
            <p className="m-0 text-sm text-muted-foreground">{v.lines.some((l) => l.dropped) ? "Pilihan pasien tidak jadi diambil, jadi tidak ada yang perlu ditagih." : v.lines.some((l) => l.free) ? "Tindakan di kunjungan ini memakai sesi paket atau ditandai dokter sebagai perawatan tanpa tagihan." : "Semua pilihan pasien memakai sesi paket yang sudah dipesan."}</p>
          </section>
        )
        : settled || (first.length === 0 && (d.packages.length > 0 || more.length > 0)) ? null
        : usable ? <Disclosure summary="Tagih sekarang tanpa memakai paket">{bill}</Disclosure> : bill}
      {!paid && extra}
      {/* N01: a package has its own bill, so a visit may need both: this list keeps the second one from being forgotten. */}
      {pays && d.packages.some((r) => r.patient && !d.uses.some((u) => u.kind === "sell" && u.href === packageSale(r))) && (
        <FormSection title="Paket dipilih" description="Paket dijual dengan tagihan sendiri." stacked>
          <ul aria-label="Paket dipilih" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {d.packages.filter((r) => r.patient && !d.uses.some((u) => u.kind === "sell" && u.href === packageSale(r))).map((r) => (
              <li key={r.item_id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                <ItemCell name={r.name ?? "Paket"} />
                <Link href={packageSale(r)} aria-label={`Jual Paket ${r.name ?? ""}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Jual Paket</Link>
              </li>
            ))}
          </ul>
        </FormSection>
      )}
      {/* The next bill for products and medicines only: the first one is out, or package sessions pay the treatments. */}
      {(d.issued || d.covered) && waiting.length > 0 && (
        <IssueForm tz={tz} former={d.former} offers={d.offers} ctx={d.ctx} branch={branch} visit={v.visit_id} patient={patient} label="Buat tagihan produk dan obat" second={owes} initial={waiting} products />
      )}
      {/* MW-12: the patient takes one more product after the first bill is out */}
      {pays && (d.issued || d.covered || settled) && waiting.length === 0 && (
        <Disclosure summary="Tambah Produk">
          <IssueForm tz={tz} former={d.former} offers={d.offers} ctx={d.ctx} branch={branch} visit={v.visit_id} patient={patient} label="Buat tagihan produk" second initial={[]} products />
        </Disclosure>
      )}
      <Suspense fallback={null}><VisitDeposit visit={v.visit_id} /></Suspense>
      <LaterBills rows={v.later} />
      <StoppedProducts rows={v.stopped} />
      {d.made && !d.made.fixed && d.made.items.some((i) => i.kind === "service") && (
        <FormSection title="Tindakan yang dipilih" description="Bila pasien berubah pikiran setelah mendengar harganya, tandai di sini. Rencana dokter tidak berubah." stacked>
          <MadeChoices ctx={d.ctx} visit={v.visit_id} made={{ ...d.made, items: d.made.items.filter((i) => i.kind === "service") }} />
        </FormSection>
      )}
      <VisitProducts ctx={d.ctx} products={v.products} marks={!v.closed && MARKERS.has(d.role)} />
      {rebill.length > 0 && (
        <Disclosure summary="Tagih lagi yang uangnya sudah dikembalikan">
          <IssueForm tz={tz} former={d.former} offers={d.offers} ctx={d.ctx} branch={branch} visit={v.visit_id} patient={patient} label="Tagih lagi" second
            initial={inStock(rebill.map((r) => ({ item_id: r.item_id, name: r.name ?? "Item", price: r.price, quantity: r.units })))} />
        </Disclosure>
      )}
      <SessionLines names={[...v.lines.filter((l) => l.session), ...d.additions.filter((a) => a.session)].map((l) => l.name)}
        card={v.patient && `/kasir/paket-saldo/${v.patient.id}/kartu`} manage={v.patient && !v.closed && !d.issued ? `/kasir/paket-saldo/${v.patient.id}#paket` : null} />
      <Suspense fallback={null}><PaidEarlierList visit={v.visit_id} /></Suspense>
      <FreeLines names={[...v.lines.filter((l) => l.free), ...d.additions.filter((a) => a.free)].map((l) => l.name)} />
      {!quiet && next}
      {pays && <p className={muted}>Tagihan berisi pilihan pasien, obat dari resep, dan produk yang ditambahkan di sini. Obat yang perlu resep tidak bisa ditambahkan.</p>}
      {d.additions.length > 0 && (
        <FormSection title="Tindakan Tambahan" description="Tindakan yang ditambahkan dokter. Ditagih terpisah dari tagihan pertama." stacked>
          <ul aria-label="Tindakan tambahan" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {d.additions.map((a) => {
              const st = a.free ? { label: "Tanpa tagihan", tone: "success" as const } : a.session ? { label: "Memakai sesi paket", tone: "success" as const } : a.invoice_line_id ? (a.paid ? { label: "Lunas", tone: "success" as const } : { label: "Belum dibayar", tone: "warning" as const })
                : a.counted ? { label: "Selesai, belum ditagih", tone: "warning" as const } : a.release ? { label: "Boleh mulai sebelum bayar", tone: "neutral" as const }
                : { label: "Menunggu bayar", tone: "warning" as const };
              return (
                <li key={a.plan_item_id} className="grid min-w-0 gap-2 py-3 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <ItemCell name={`${a.name} × ${a.quantity}`} badge={<StatusBadge tone={st.tone}>{st.label}</StatusBadge>}
                      code={[a.authorized_by && `Disetujui ${a.authorized_by}`, a.release && `Diizinkan ${a.release.released_by ?? "staf"}, penagih ${a.release.collector ?? "belum tercatat"}`,
                        !a.consent_active && "Persetujuan pasien belum aktif"].filter(Boolean).join(" · ")} />
                    <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-4 gap-y-2">
                      {!a.session && !a.free && <span className="text-sm font-medium tabular-nums">{a.price == null ? "Harga belum ada" : rp(a.price * a.quantity)}</span>}
                      {a.invoice_id && <Link href={`/kasir/${a.invoice_id}`} aria-label={`${a.paid || !PAYERS.has(d.role) ? "Lihat Tagihan" : "Terima Pembayaran"} ${a.name}`} className={`${buttonVariants({ variant: a.paid || !PAYERS.has(d.role) ? "outline" : "default", size: "sm" })} no-underline`}>{a.paid || !PAYERS.has(d.role) ? "Lihat Tagihan" : "Terima Pembayaran"}</Link>}
                    </span>
                  </div>
                  {!v.closed && !a.invoice_line_id && !a.session && !a.free && !a.release && RELEASERS.has(d.role) && (
                    <ReleaseAdditionForm ctx={d.ctx} plan={a.plan_item_id} name={a.name} collectors={d.collectors} />
                  )}
                </li>
              );
            })}
          </ul>
        </FormSection>
      )}
    </>
  );
  return (
    <>
      <PageTitle title={d.issued || settled ? "Tagihan Kunjungan" : "Buat Tagihan"} back={{ label: "Kasir", href: "/kasir" }}
        subtitle={d.issued || settled ? d.additions.some((a) => (a.invoice_id ? !a.paid : !a.session && !a.free)) ? "Tagihan pertama sudah terbit. Tindakan tambahan belum selesai dibayar." : "Tagihan yang sudah terbit untuk kunjungan ini." : "Periksa pilihan pasien di kunjungan ini, lalu terbitkan tagihannya."} />
      {quiet ? <FormColumns side={<>{who}{next}</>}>{parts}</FormColumns> : <>{who}{parts}</>}
    </>
  );
}

export default function BuatTagihanPage({ params }: { params: Promise<{ visitId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body params={params} /></Suspense></Main>;
}
