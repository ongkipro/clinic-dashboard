// Stok ▸ Item detail (UX-11): batches in FEFO order with fitness (CLIN-019), the open vial and its use-by, the next
// batch FEFO takes, the level and the recent card. Terima Stok is the header action, in a sheet; Atur Min/Target, batch
// Karantina / Tarik / Lepas and Buka Vial for the roles that may.
import { ArrowLeftRight, Package, ClipboardList } from "lucide-react";
import Link from "next/link";
import type { Metadata } from "next";
import { Suspense } from "react";
import { branchHref } from "../../../../../components/shell/branch-select";
import { DetailPage } from "../../../../../components/templates/templates";
import { LoadingList, SuccessNotice } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { Facts } from "../../../katalog/page-parts";
import { loadItem } from "../../data";
import { ApprovalLink, branchQ, link, muted, NotOkState, RecallRecipients, UntilBadge, wideRole } from "../../frame";
import { COSMETIC_INJECTED } from "../../../../../modules/inventory/cosmetic-number";
import { hasPack } from "../../../../../modules/inventory/pack";
import { BatchActions, ClassForm, ItemForm, LevelForm, ReceiveForm, RetireSpecialForm, SpecialForm, VialDisposeForm } from "../../forms";
import { MarkHistory } from "../marks";
import { RefillDaysForm } from "../refill";
import { ProfileForm } from "../../golongan/forms";
import { MISSING, profileFacts } from "../../golongan/labels";
import { BATCH_STATE, CLASS_LABEL, date, KIND_LABEL, moveName, ORDERERS, orderedText, PATIENT_USE_LABEL, qty, STORAGE_LABEL, UNFIT_LABEL, when } from "../../labels";

export const metadata: Metadata = { title: "Item · Stok" };

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const q = await searchParams;
  const d = await loadItem(id, typeof q.cabang === "string" ? q.cabang : undefined, typeof q.lacak === "string" ? q.lacak : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Item" page="/stok/item" />;
  const i = d.item;
  const at = branchQ(d.stock.role, d.branch.id);
  // Audit V5: the item's total on hand in the header (the batch rows are per batch).
  const fit = i.batches.reduce((n, b) => n + b.fit_quantity, 0);
  const low = i.level !== null && fit < i.level.min_qty;
  const depotName = (x: string) => d.depots.find((p) => p.id === x)?.name ?? "depot";
  // Buka Vial (HYG-AUDIT-46): the active depots holding the batch with no open vial there. A lapsed vial is wasted first (Buang Sisa
  // Vial): opening over it is refused in SQL (HYG-AUDIT-47, stock_vial_open_do 0166).
  const openIn = (b: (typeof i.batches)[number]) => b.quantity > 0 && !b.unfit
    ? b.holdings.filter((h) => h.quantity > 0 && d.depots.some((p) => p.id === h.depot_id && p.active) && !b.vials.some((v) => v.depot_id === h.depot_id))
        .map((h) => ({ id: h.depot_id, name: depotName(h.depot_id) }))
    : [];
  const facts: [string, React.ReactNode][] = [
    ["Satuan pakai", i.unit],
    ["Kelas bahan", CLASS_LABEL[d.cls] ?? "Lainnya"],
    ["Suhu simpan", STORAGE_LABEL[i.storage]],
    ...(i.vial_size !== null ? [["Vial", `${qty(i.vial_size, i.unit)}, dipakai paling lama ${i.opened_use_hours} jam setelah dibuka${i.opened_use_source ? ` (${i.opened_use_source})` : ""}`] as [string, string]] : []),
    ...(i.toxin && i.opened_use_hours !== null && i.opened_use_hours > 4 && !i.opened_use_source
      ? [["Perlu dicek", "Batas pakai toksin lebih dari 4 jam belum punya sumber. Apoteker mencocokkannya dengan brosur di kemasan, lalu mengisi sumbernya di Data Item."] as [string, string]] : []),
    // What the marks mean for whoever counts or uses the item, also for a role that cannot change them (STOCK-07, STOCK-12).
    ...(i.toxin || i.high_value ? [["Tanda", [i.toxin && "Toksin", i.high_value && "Nilai tinggi"].filter(Boolean).join(", ")] as [string, string]] : []),
    ...(i.patient_use ? [["Setelah dibuka", PATIENT_USE_LABEL[i.patient_use]] as [string, string]] : []),
    ...(i.registration_no ? [["Nomor izin edar", i.registration_no] as [string, string]] : []),
    ...(d.number.registration_until ? [["Berlaku sampai", <span key="u" className="inline-flex min-w-0 flex-wrap items-center gap-2">{date(d.number.registration_until)}<UntilBadge days={d.number.registration_days} /></span>] as [string, React.ReactNode]] : []),
    ...(d.number.registration_checked_on ? [["Dicek di cekbpom", date(d.number.registration_checked_on)] as [string, string]] : []),
    ...(d.number.barcode ? [["Barcode", d.number.barcode] as [string, string]] : []),
    ...(d.injected ? [["Perlu dicek", <span key="c" className="text-destructive">{COSMETIC_INJECTED}</span>] as [string, React.ReactNode]] : []),
  ];
  return (
    <DetailPage as="section" back={{ label: "Master Item", href: `/stok/item${at}` }} title={i.name}
      subtitle={`${KIND_LABEL[i.kind]} · ${i.code} · ${qty(fit, i.unit)} layak pakai${i.level ? ` · minimum ${qty(i.level.min_qty, i.unit)}` : ""}`}
      meta={wideRole(d.stock.role) ? d.branch.name : undefined}
      status={!i.active ? { tone: "locked", label: "Nonaktif" } : fit === 0 ? { tone: "danger", label: "Habis" } : low ? { tone: "warning", label: "Rendah" } : undefined}
      avatar={<Package />}
      facts={facts}
      secondary={[{ label: "Kartu Stok", href: `/stok/kartu${at || "?"}${at ? "&" : ""}item=${i.id}`, icon: <ArrowLeftRight /> },
        // the next step of an item that runs out, filled in with this item only
        ...(i.active && low && ORDERERS.has(d.stock.role) ? [{ label: "Buat PO", href: `/pembelian/po/baru?dari=menipis&barang=${i.id}${wideRole(d.stock.role) ? `&cabang=${d.branch.id}` : ""}`, icon: <ClipboardList /> }] : [])]}
      actionSlot={d.stock.can_receive && <ReceiveForm ctx={d.ctx} item={i.id} branch={d.branch.id} unit={i.unit} pack={hasPack(i) ? { unit: i.purchase_unit, size: i.pack_size } : undefined} suppliers={d.suppliers} />}
      sections={[
        { id: "batch", label: i.batches.length > 1 ? "Batch (kedaluwarsa terdekat di atas)" : "Batch", content: (
          i.batches.length === 0 ? <p className={muted}>{d.stock.can_receive ? "Belum ada batch di cabang ini. Catat yang pertama dengan Terima Stok." : "Belum ada batch di cabang ini."}</p> : (
            <ul aria-label="Batch" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
              {i.batches.map((b) => (
                <li key={b.id} className="grid min-w-0 gap-3 py-5 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3 className="m-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{`Batch ${b.batch_no}`}</h3>
                    {b.unfit ? <StatusBadge tone="danger">{UNFIT_LABEL[b.unfit]}</StatusBadge> : b.state === "active" && b.quantity === 0 ? <StatusBadge tone="neutral">Habis</StatusBadge> : <StatusBadge tone={BATCH_STATE[b.state].tone}>{BATCH_STATE[b.state].label}</StatusBadge>}
                    {b.id === i.next_batch_id && <StatusBadge tone="neutral">Dipakai berikutnya</StatusBadge>}
                  </div>
                  <Facts rows={[
                    ["Kedaluwarsa", date(b.expiry)],
                    ["Sisa", b.fit_quantity === b.quantity ? qty(b.quantity, i.unit) : `${qty(b.quantity, i.unit)}, layak pakai ${qty(b.fit_quantity, i.unit)}`],
                    ...(b.hold_reason ? [["Alasan", b.hold_reason] as [string, string]] : []),
                  ]} />
                  {d.releases.filter((r) => r.batch_id === b.id).map((r) => (
                    <p key={r.id} className={muted}>{`Dilepas ${date(r.at)}${r.by ? ` oleh ${r.by}` : ""}: ${r.reason}. `}<a href={`/stok/item/berkas/${r.id}`} className="text-foreground underline underline-offset-2">{`Unduh ${r.file_name}`}</a></p>
                  ))}
                  {/* Each open vial with its depot (a batch may have one per depot); the pharmacist wastes a remainder (HYG-AUDIT-45). */}
                  {b.vials.map((v) => {
                    const waits = d.pendingVials.has(v.id);
                    return (
                      <div key={v.id} data-vial={v.id} className="grid min-w-0 justify-items-start gap-2 border-t border-border pt-3 [&>form]:w-full">
                        <span className="text-sm [overflow-wrap:anywhere]">
                          {`Vial terbuka${d.depots.length > 0 ? ` di ${depotName(v.depot_id)}` : ""}: sisa ${qty(v.remaining, i.unit)}, batas pakai ${when(v.use_by)}`}
                          {v.lapsed && !waits && <> <StatusBadge tone="danger">Lewat batas pakai</StatusBadge></>}
                        </span>
                        {waits && <StatusBadge tone="warning">Buang sisa vial menunggu persetujuan</StatusBadge>}
                        {/* Kept mounted once the request is pending so its answer stays on screen (round 4); it renders nothing else then. */}
                        {d.stock.role === "pharmacist" && (d.witnesses.length > 0
                          ? <VialDisposeForm ctx={d.ctx} vial={v.id} label={b.batch_no} remaining={qty(v.remaining, i.unit)} depot={depotName(v.depot_id)} lapsed={v.lapsed}
                              witnesses={d.witnesses} pending={waits} />
                          : !waits && <p className={muted}>Belum ada staf lain di cabang ini yang bisa menjadi saksi.</p>)}
                        {waits && <ApprovalLink id={d.pendingVials.get(v.id) ?? null} own={d.own} decides={d.decides.includes(d.pendingVials.get(v.id) ?? "")} />}
                      </div>
                    );
                  })}
                  {d.recalls[b.id] ? <RecallRecipients trace={d.recalls[b.id]} linkDispensing />
                    : b.state === "recalled" && d.stock.role === "pharmacist" && (
                      <Link href={branchHref(`/stok/item/${id}`, typeof q.cabang === "string" ? q.cabang : "", { lacak: b.id })} className={`${link} justify-self-start`}>Lacak penerima</Link>
                    )}
                  <BatchActions ctx={d.ctx} batch={b.id} state={b.state} vialItem={i.vial_size !== null} canHold={d.stock.can_hold && b.quantity > 0}
                    canOpen={d.stock.can_open_vial} openIn={openIn(b)} label={b.batch_no} />
                </li>
              ))}
            </ul>
          )
        ) },
        ...(d.stock.can_edit_items ? [{ id: "data", label: "Data Item", content: (
          <div className="grid min-w-0 gap-6">
            <ItemForm ctx={d.ctx} value={{ id: i.id, name: i.name, unit: i.unit, vial_size: i.vial_size, opened_use_hours: i.opened_use_hours, opened_use_source: i.opened_use_source, storage: i.storage, registration_no: i.registration_no, high_value: i.high_value, active: i.active, material_class: d.cls,
              toxin: i.toxin, patient_use: i.patient_use, purchase_unit: i.purchase_unit, pack_size: i.pack_size, ...d.number }}
              unitLocked={i.batches.length > 0 || i.level !== null} />
            <div className="border-t border-border pt-6"><ClassForm ctx={d.ctx} item={i.id} value={d.cls} /></div>
          </div>
        ) }] : []),
        { id: "batas", label: "Batas Stok", side: true, content: (
          <div className="grid min-w-0 gap-3">
            <p className="m-0 tabular-nums">{i.level ? `Minimum ${qty(i.level.min_qty, i.unit)} · Target ${qty(i.level.target_qty, i.unit)}` : "Belum diatur untuk cabang ini."}</p>
            {d.ordered.length > 0 && <p className="m-0 text-sm [overflow-wrap:anywhere]">{orderedText(d.ordered, i.unit)}</p>}
            {d.stock.can_set_levels && <LevelForm ctx={d.ctx} item={i.id} branch={d.branch.id} min={i.level?.min_qty ?? null} target={i.level?.target_qty ?? null} unit={i.unit} />}
          </div>
        ) },
        // P17: the group decides whether a prescription is needed and which checks the hand-over asks
        ...(d.profile ? [{ id: "golongan", label: "Golongan Produk", side: true, content: (
          <div className="grid min-w-0 gap-3">
            <Facts rows={profileFacts(d.profile)} />
            {d.profile.incomplete && <StatusBadge tone="warning" className="justify-self-start">{MISSING[d.profile.incomplete]}</StatusBadge>}
            {d.stock.role === "pharmacist" && <ProfileForm ctx={d.ctx} p={d.profile} />}
          </div>
        ) }] : []),
        // P27: cosmetics only; a medicine, a device or a material never gets a refill reminder, so nothing is shown there
        ...(d.refill.allowed ? [{ id: "lama-pakai", label: "Lama Pakai", side: true, content: (
          <div className="grid min-w-0 gap-3">
            <p className="m-0 text-sm">{d.refill.days === null ? "Belum diisi, jadi pasien tidak diingatkan isi ulang." : `Satu ${i.unit} habis dalam ${d.refill.days} hari.`}</p>
            {d.refill.can_set && <RefillDaysForm ctx={d.ctx} item={i.id} days={d.refill.days} unit={i.unit} />}
          </div>
        ) }]
          // a product without its number may be a cosmetic: whoever sets this learns what is missing
          : d.refill.can_set && i.kind === "product" && !i.registration_no && i.vial_size === null ? [{ id: "lama-pakai", label: "Lama Pakai", side: true, content: (
            <p className={muted}>Untuk pengingat isi ulang kosmetik. Dapat diisi setelah nomor izin edar kosmetik (diawali NA sampai NE) dicatat di Data Item.</p>
          ) }] : []),
        ...(i.marks.length > 0 ? [{ id: "riwayat-tanda", label: "Riwayat Tanda", side: true, content: <MarkHistory marks={i.marks} /> }] : []),
        // PR-18 special list (HYG-AUDIT-22): shown to its readers; only the pharmacist may add (special_item_add) or retire a wrong mark
        // (special_item_retire, HYG-AUDIT-25). Both forms stay mounted in fixed slots so the one that just succeeded keeps its status notice
        // when the revalidated page flips d.special (each form hides itself when it does not apply).
        ...(d.special || d.stock.role === "pharmacist" ? [{ id: "khusus", label: "Tanda Khusus", side: true, content: (
          <div className="grid min-w-0 gap-3">
            {d.special ? <>
              <StatusBadge tone="danger" className="justify-self-start">Obat khusus</StatusBadge>
              <p className={muted}>{`${d.special.reason}. Tidak dapat diresepkan, diserahkan, atau dipakai di ruang tindakan.`}</p>
            </> : <p className={muted}>Item ini tidak ditandai sebagai obat khusus.</p>}
            {d.stock.role === "pharmacist" && <SpecialForm ctx={d.ctx} catalog={i.catalog_item_id} name={i.name} listed={!!d.special} />}
            {d.stock.role === "pharmacist" && <RetireSpecialForm ctx={d.ctx} catalog={i.catalog_item_id} name={i.name} listed={!!d.special} />}
          </div>
        ) }] : []),
      ]}
      timeline={d.card.length > 0 ? d.card.map((m) => ({ at: m.created_at, label: `${moveName(m)} ${m.quantity > 0 ? "+" : ""}${qty(m.quantity, i.unit)}`, detail: `Batch ${m.batch_no}, sisa batch ${qty(m.balance_after, i.unit)}` })) : undefined}>
      {q.baru === "1" && <SuccessNotice message="Item ditambahkan ke Master Item." />}
    </DetailPage>
  );
}

export default function ItemDetailPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}><Body {...props} /></Suspense>
    </main>
  );
}
