// Stok ▸ Item detail (UX-11): batches in FEFO order with fitness (CLIN-019), the open vial and its use-by, the next
// batch FEFO takes, the level and the recent card. Terima Stok is the header action, in a sheet; Atur Min/Target, batch
// Karantina / Tarik / Lepas and Buka Vial for the roles that may.
import { ArrowLeftRight, ClipboardList, Package, PackagePlus } from "lucide-react";
import { ASKERS } from "../../permintaan/data";
import Link from "next/link";
import type { Metadata } from "next";
import { Suspense } from "react";
import { branchHref } from "../../../../../components/shell/branch-select";
import { type DataColumn, DataTable, UntilTier } from "../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../components/templates/person";
import { DetailPage } from "../../../../../components/templates/templates";
import { Disclosure } from "../../../../../components/ui/disclosure";
import { LoadingList, SuccessNotice } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { Facts } from "../../../../../components/templates/facts";
import { loadItem } from "../../data";
import { ApprovalLink, branchQ, link, muted, NotOkState, RecallRecipients, Two, UntilBadge, wideRole } from "../../frame";
import { COSMETIC_INJECTED } from "../../../../../modules/inventory/cosmetic-number";
import { hasPack } from "../../../../../modules/inventory/pack";
import { BatchActions, ClassForm, ItemForm, LevelForm, ReceiveForm, RetireSpecialForm, SpecialForm, VialDisposeForm } from "../../forms";
import { MarkHistory } from "../marks";
import { RefillDaysForm } from "../refill";
import { ProfileForm } from "../../golongan/forms";
import { MISSING, profileFacts } from "../../golongan/labels";
import { BATCH_STATE, CLASS_LABEL, date, dayOf, KIND_LABEL, moveName, ORDERERS, orderedText, otherSide, PATIENT_USE_LABEL, qty, STORAGE_LABEL, UNFIT_LABEL, when } from "../../labels";

export const metadata: Metadata = { title: "Item · Stok" };

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const q = await searchParams;
  const d = await loadItem(id, typeof q.cabang === "string" ? q.cabang : undefined, typeof q.lacak === "string" ? q.lacak : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Item" page="/stok/item" />;
  const i = d.item;
  const at = branchQ(d.stock.role, d.branch.id);
  // Goods that go to another room of the same branch: the first of the two lines has a balance without them, which reads as a loss, so only the second names it.
  type Move = (typeof d.card)[number];
  const inside = (m: Move) => m.kind === "transfer_out" && m.source_id !== null && d.card.some((x) => x.kind === "transfer_in" && x.batch_id === m.batch_id && x.source_id === m.source_id && x.quantity === -m.quantity);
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
  // What is still here, the one to use next first; what is used up waits closed under it.
  type Batch = (typeof i.batches)[number];
  const held = i.batches.filter((b) => b.quantity > 0 || b.vials.length > 0).sort((a, b) => Number(b.id === i.next_batch_id) - Number(a.id === i.next_batch_id));
  const gone = i.batches.filter((b) => !held.includes(b));
  const wideBranch = wideRole(d.stock.role) ? `&cabang=${d.branch.id}` : "";
  const status = (b: Batch) => (b.unfit ? <StatusBadge tone={b.quantity === 0 ? "neutral" : "danger"}>{b.quantity === 0 ? `Habis, ${UNFIT_LABEL[b.unfit].toLowerCase()}` : UNFIT_LABEL[b.unfit]}</StatusBadge>
    : b.state === "active" && b.quantity === 0 ? <StatusBadge tone="neutral">Habis</StatusBadge> : <StatusBadge tone={BATCH_STATE[b.state].tone}>{BATCH_STATE[b.state].label}</StatusBadge>);
  const columns: [DataColumn<Batch>, ...DataColumn<Batch>[]] = [
    { id: "batch", label: "Batch", cell: (b) => <ItemCell name={b.batch_no} code={<>{b.id === i.next_batch_id && <span className="block font-medium text-foreground">Dipakai berikutnya</span>}<UntilTier at="t4">{`Kedaluwarsa ${date(b.expiry)}`}</UntilTier></>} /> },
    { id: "kedaluwarsa", label: "Kedaluwarsa", at: "t4", cell: (b) => date(b.expiry) },
    { id: "sisa", label: "Sisa", numeric: true, cell: (b) => <Two a={<span className="whitespace-nowrap">{qty(b.quantity, i.unit)}</span>} b={b.fit_quantity !== b.quantity && b.fit_quantity > 0 ? `layak pakai ${qty(b.fit_quantity, i.unit)}` : undefined} /> },
    { id: "status", label: "Status", cell: (b) => (
      <span className="grid min-w-0 justify-items-start gap-1">
        {status(b)}
        {b.hold_reason && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{b.hold_reason}</span>}
        {/* the next step of a batch that may never be used again */}
        {b.quantity > 0 && (b.unfit === "recalled" || b.unfit === "expired") && (["pharmacist", "owner"].includes(d.stock.role)
          ? <Link href={`/stok/pemusnahan${at}`} className={link}>Buka Pemusnahan</Link>
          : <span className="text-xs text-muted-foreground">Jangan dipakai. Apoteker yang mencatat pemusnahannya.</span>)}
        {/* 0558: a recall usually sends it back; also the units that came from another branch */}
        {b.quantity > 0 && b.state === "recalled" && ["pharmacist", "purchasing", "manager", "admin_pusat", "owner"].includes(d.stock.role)
          && <Link href={`/pembelian/retur/baru?batch=${b.id}${wideBranch}`} className={link}>Retur ke Pemasok</Link>}
        {b.state === "recalled" && !d.recalls[b.id] && d.stock.role === "pharmacist"
          && <Link href={`${branchHref(`/stok/item/${id}`, typeof q.cabang === "string" ? q.cabang : "", { lacak: b.id })}#lacak`} className={link}>Lacak Penerima</Link>}
      </span>
    ) },
    ...(d.stock.can_hold || (d.stock.can_open_vial && i.vial_size !== null) ? [{ id: "aksi", label: "Aksi", cell: (b: Batch) => (
      <BatchActions ctx={d.ctx} batch={b.id} state={b.state} vialItem={i.vial_size !== null} canHold={d.stock.can_hold} left={b.quantity} unit={i.unit} branch={d.branch.name} reach={d.reach[b.id]}
        canOpen={d.stock.can_open_vial} openIn={openIn(b)} label={b.batch_no} />
    ) }] : []),
  ];
  const facts: [string, React.ReactNode][] = [
    ["Satuan pakai", i.unit],
    ["Kelas bahan", CLASS_LABEL[d.cls] ?? "Lainnya"],
    ["Suhu simpan", STORAGE_LABEL[i.storage]],
    ...(i.vial_size !== null ? [["Vial", `${qty(i.vial_size, i.unit)}, dipakai paling lama ${i.opened_use_hours} jam setelah dibuka${i.opened_use_source ? ` (${i.opened_use_source})` : ""}`] as [string, string]] : []),
    ...(d.number.keep_open_months ? [["Tahan setelah dibuka", `${d.number.keep_open_months} bulan`] as [string, string]] : []),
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
      picture={d.photo}
      facts={facts}
      secondary={[{ label: "Kartu Stok", href: `/stok/kartu${at || "?"}${at ? "&" : ""}item=${i.id}`, icon: <ArrowLeftRight /> },
        // the next step of an item that runs out, filled in with this item only
        ...(i.active && ASKERS.has(d.stock.role) ? [{ label: "Minta Barang", href: `/stok/permintaan/baru?barang=${i.id}`, icon: <PackagePlus /> }] : []),
        ...(i.active && low && ORDERERS.has(d.stock.role) ? [{ label: "Buat PO", href: `/pembelian/po/baru?dari=menipis&barang=${i.id}${wideRole(d.stock.role) ? `&cabang=${d.branch.id}` : ""}`, icon: <ClipboardList /> }] : [])]}
      actionSlot={d.stock.can_receive && <ReceiveForm ctx={d.ctx} item={i.id} branch={d.branch.id} unit={i.unit} pack={hasPack(i) ? { unit: i.purchase_unit, size: i.pack_size } : undefined} suppliers={d.suppliers} />}
      sections={[
        { id: "batch", label: "Batch", content: (
          i.batches.length === 0 ? <p className={muted}>{d.stock.can_receive ? "Belum ada batch di cabang ini. Catat yang pertama dengan Terima Stok." : "Belum ada batch di cabang ini."}</p> : (
            <div className="grid min-w-0 gap-4">
              {held.length > 0 ? <DataTable caption="Batch" from="40em" rows={held} rowKey={(b) => b.id} columns={columns} /> : <p className={muted}>Tidak ada batch yang masih bersisa di cabang ini.</p>}
              {/* Each open vial with its depot (a batch may have one per depot); the pharmacist wastes a remainder (HYG-AUDIT-45). */}
              {held.some((b) => b.vials.length > 0) && (
                <ul aria-label="Vial terbuka" className="m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0">
                  {held.flatMap((b) => b.vials.map((v) => {
                    const waits = d.pendingVials.has(v.id);
                    return (
                      <li key={v.id} data-vial={v.id} className="grid min-w-0 justify-items-start gap-2 px-[16px] py-3 [&>form]:w-full">
                        <span className="text-sm [overflow-wrap:anywhere]">
                          {`Vial terbuka${d.depots.length > 0 ? ` di ${depotName(v.depot_id)}` : ""}: sisa ${qty(v.remaining, i.unit)}, batas pakai ${when(v.use_by)}`}
                          {v.lapsed && !waits && <> <StatusBadge tone="danger">Lewat batas pakai</StatusBadge></>}
                          <span className="block text-xs text-muted-foreground">{`Batch ${b.batch_no}`}</span>
                        </span>
                        {waits && <StatusBadge tone="warning">Buang sisa vial menunggu persetujuan</StatusBadge>}
                        {/* Kept mounted once the request is pending so its answer stays on screen (round 4); it renders nothing else then. */}
                        {d.stock.role === "pharmacist" && (d.witnesses.length > 0
                          ? <VialDisposeForm ctx={d.ctx} vial={v.id} label={b.batch_no} remaining={qty(v.remaining, i.unit)} depot={depotName(v.depot_id)} lapsed={v.lapsed}
                              witnesses={d.witnesses} pending={waits} />
                          : !waits && <p className={muted}>Belum ada staf lain di cabang ini yang bisa menjadi saksi.</p>)}
                        {waits && <ApprovalLink id={d.pendingVials.get(v.id) ?? null} own={d.own} decides={d.decides.includes(d.pendingVials.get(v.id) ?? "")} />}
                      </li>
                    );
                  }))}
                </ul>
              )}
              {i.batches.filter((b) => d.recalls[b.id]).map((b) => (
                <div key={b.id} id="lacak" className="grid min-w-0 scroll-mt-20 gap-2">
                  <h3 className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{`Pelacakan batch ${b.batch_no}`}</h3>
                  <RecallRecipients trace={d.recalls[b.id]} linkDispensing />
                </div>
              ))}
              {gone.length > 0 && (
                <Disclosure summary="Sudah habis" count={gone.length}>
                  <div className="pt-2"><DataTable caption="Batch yang sudah habis" rows={gone} rowKey={(b) => b.id} columns={columns} /></div>
                </Disclosure>
              )}
              {d.releases.length > 0 && (
                <div className="grid min-w-0 gap-1">
                  {d.releases.map((r) => (
                    <p key={r.id} className={muted}>{`Batch ${i.batches.find((b) => b.id === r.batch_id)?.batch_no ?? ""} dilepas ${dayOf(r.at)}${r.by ? ` oleh ${r.by}` : ""}: ${r.reason}. `}<a href={`/stok/item/berkas/${r.id}`} className="text-foreground underline underline-offset-2">{`Unduh ${r.file_name}`}</a></p>
                  ))}
                </div>
              )}
            </div>
          )
        ) },
        ...(d.stock.can_edit_items ? [{ id: "data", label: "Data Item", content: (
          // closed: the values stand above, the form is for the day something changes; ?ubah=1 comes from a page that names a missing value
          <Disclosure summary="Ubah Data" open={q.ubah === "1" || undefined}>
          <div className="grid min-w-0 gap-6 pt-4">
            <ItemForm ctx={d.ctx} value={{ id: i.id, name: i.name, unit: i.unit, vial_size: i.vial_size, opened_use_hours: i.opened_use_hours, opened_use_source: i.opened_use_source, storage: i.storage, registration_no: i.registration_no, high_value: i.high_value, active: i.active, material_class: d.cls,
              toxin: i.toxin, patient_use: i.patient_use, purchase_unit: i.purchase_unit, pack_size: i.pack_size, ...d.number }}
              unitLocked={i.batches.length > 0 || i.level !== null} />
            <div className="border-t border-border pt-6"><ClassForm ctx={d.ctx} item={i.id} value={d.cls} /></div>
          </div>
          </Disclosure>
        ) }] : []),
        { id: "batas", label: "Batas Stok", side: true, content: (
          <div className="grid min-w-0 gap-3">
            <p className="m-0 tabular-nums">{i.level ? `Minimum ${qty(i.level.min_qty, i.unit)} · Target ${qty(i.level.target_qty, i.unit)}` : "Belum diatur untuk cabang ini."}</p>
            {d.ordered.length > 0 && <p className="m-0 text-sm [overflow-wrap:anywhere]">{orderedText(d.ordered, i.unit)}</p>}
            {d.stock.can_set_levels && <LevelForm ctx={d.ctx} item={i.id} branch={d.branch.id} min={i.level?.min_qty ?? null} target={i.level?.target_qty ?? null} unit={i.unit} />}
          </div>
        ) },
        // P17: the group decides whether a prescription is needed and which checks the hand-over asks
        ...(d.profile ? [{ id: "golongan", label: "Golongan Produk", content: (
          <div className="grid min-w-0 gap-3">
            <Facts rows={profileFacts(d.profile)} />
            {d.profile.incomplete && <StatusBadge tone="warning" className="justify-self-start">{MISSING[d.profile.incomplete]}</StatusBadge>}
            {d.stock.role === "pharmacist" && <ProfileForm ctx={d.ctx} p={d.profile} />}
          </div>
        ) }] : []),
        // P27: cosmetics only; a medicine, a device or a material never gets a refill reminder, so nothing is shown there
        ...(d.refill.allowed ? [{ id: "lama-pakai", label: "Lama Pakai", content: (
          <div className="grid min-w-0 gap-3">
            <p className="m-0 text-sm">{d.refill.days === null ? "Belum diisi, jadi pasien tidak diingatkan isi ulang." : `Satu ${i.unit} habis dalam ${d.refill.days} hari.`}</p>
            {d.refill.can_set && <RefillDaysForm ctx={d.ctx} item={i.id} days={d.refill.days} unit={i.unit} />}
          </div>
        ) }]
          // a product without its number may be a cosmetic: whoever sets this learns what is missing
          : d.refill.can_set && i.kind === "product" && !i.registration_no && i.vial_size === null ? [{ id: "lama-pakai", label: "Lama Pakai", content: (
            <p className={muted}>Untuk pengingat isi ulang kosmetik. Dapat diisi setelah nomor izin edar kosmetik (diawali NA sampai NE) dicatat di Data Item.</p>
          ) }] : []),
        ...(i.marks.length > 0 ? [{ id: "riwayat-tanda", label: "Riwayat Tanda", side: true, content: <MarkHistory marks={i.marks} /> }] : []),
        // PR-18 special list (HYG-AUDIT-22): shown to its readers; only the pharmacist may add (special_item_add) or retire a wrong mark
        // (special_item_retire, HYG-AUDIT-25). Both forms stay mounted in fixed slots so the one that just succeeded keeps its status notice
        // when the revalidated page flips d.special (each form hides itself when it does not apply).
        ...(d.special || d.stock.role === "pharmacist" ? [{ id: "khusus", label: "Tanda Khusus", content: (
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
      timeline={d.card.length > 0 ? d.card.map((m) => ({ at: m.created_at, label: `${moveName(m)} ${m.quantity > 0 ? "+" : ""}${qty(m.quantity, i.unit)}`, detail: [otherSide(m), m.depot, `batch ${m.batch_no}`, !inside(m) && `sisa batch di cabang ${qty(m.balance_after, i.unit)}`].filter(Boolean).join(", ").replace(/^./, (x) => x.toUpperCase()) })) : undefined}>
      {q.baru === "1" && <SuccessNotice message="Item ditambahkan ke Master Item." />}
    </DetailPage>
  );
}

export default function ItemDetailPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} record />}><Body {...props} /></Suspense>
    </main>
  );
}
