// Stok ▸ Item detail (UX-11): batches in FEFO order with fitness (CLIN-019), the open vial and its use-by, the next
// batch FEFO takes, the level, the recent card, and the sheets Terima Stok (prominent), Atur Min/Target, batch
// Karantina / Tarik / Lepas and Buka Vial for the roles that may.
import Link from "next/link";
import type { Metadata } from "next";
import { Suspense } from "react";
import { DetailPage } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { loadItem } from "../../data";
import { NotOkState, RecallRecipients } from "../../frame";
import { BatchActions, ClassForm, ItemForm, LevelForm, ReceiveForm, RetireSpecialForm, SpecialForm, VialDisposeForm } from "../../forms";
import { BATCH_STATE, CLASS_LABEL, date, KIND_LABEL, MOVE_LABEL, qty, STORAGE_LABEL, UNFIT_LABEL, when } from "../../labels";

export const metadata: Metadata = { title: "Item — Stok — Clinic Dashboard" };

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const q = await searchParams;
  const d = await loadItem(id, typeof q.cabang === "string" ? q.cabang : undefined, typeof q.lacak === "string" ? q.lacak : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Item" />;
  const i = d.item;
  const wide = !["manager", "pharmacist"].includes(d.stock.role);
  const back = `${wide ? `?cabang=${d.branch.id}` : ""}`;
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
  return (
    <DetailPage as="section" title={i.name}
      subtitle={`${KIND_LABEL[i.kind]} · ${i.code} · ${d.branch.name} · ${qty(fit, i.unit)} layak pakai${i.level ? ` · min ${qty(i.level.min_qty, i.unit)}` : ""}`}
      status={!i.active ? { tone: "locked", label: "Nonaktif" } : fit === 0 ? { tone: "danger", label: "Habis" } : low ? { tone: "warning", label: "Rendah" } : undefined}
      related={[{ label: "Kartu Stok", href: `/stok/kartu?item=${i.id}${wide ? `&cabang=${d.branch.id}` : ""}` }, { label: "Semua item", href: `/stok/item${back}` }]}
      sections={[
        { id: "batch", label: "Batch (FEFO)", content: (
          <div className="grid min-w-0 gap-3">
            {d.stock.can_receive && <ReceiveForm ctx={d.ctx} item={i.id} branch={d.branch.id} unit={i.unit} suppliers={d.suppliers} prominent />}
            {i.batches.length === 0 ? <p className="m-0 text-[var(--label-2)]">Belum ada batch di cabang ini.</p> : (
              <ul aria-label="Batch" className="m-0 grid min-w-0 list-none gap-2 p-0">
                {i.batches.map((b) => (
                  <li key={b.id} className="grid min-w-0 gap-2 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3">
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-semibold [overflow-wrap:anywhere]">{`Batch ${b.batch_no}`}</span>
                      {b.unfit ? <StatusBadge tone="danger">{UNFIT_LABEL[b.unfit]}</StatusBadge> : <StatusBadge tone={BATCH_STATE[b.state].tone}>{BATCH_STATE[b.state].label}</StatusBadge>}
                      {b.id === i.next_batch_id && <StatusBadge tone="neutral">Dipakai berikutnya</StatusBadge>}
                    </span>
                    <span className="text-[0.94rem] tabular-nums">{`Kedaluwarsa ${date(b.expiry)} · ${qty(b.quantity, i.unit)} · layak ${qty(b.fit_quantity, i.unit)}`}</span>
                    {b.hold_reason && <span className="text-[0.88rem] text-[var(--label-2)] [overflow-wrap:anywhere]">{b.hold_reason}</span>}
                    {/* Each open vial with its depot (a batch may have one per depot); the pharmacist wastes a remainder (HYG-AUDIT-45). */}
                    {b.vials.map((v) => (
                      <div key={v.id} data-vial={v.id} className="grid min-w-0 gap-2">
                        <span className="text-[0.88rem] [overflow-wrap:anywhere]">
                          {`Vial terbuka${d.depots.length > 0 ? ` di ${depotName(v.depot_id)}` : ""}: sisa ${qty(v.remaining, i.unit)} · batas pakai ${when(v.use_by)}`}
                          {v.lapsed && !d.pendingVials.includes(v.id) && <> · <StatusBadge tone="danger">Lewat batas pakai</StatusBadge></>}
                        </span>
                        {d.pendingVials.includes(v.id) && <StatusBadge tone="warning">Buang sisa vial menunggu persetujuan</StatusBadge>}
                        {/* Kept mounted once the request is pending so its answer stays on screen (round 4); it renders nothing else then. */}
                        {d.stock.role === "pharmacist" && (d.witnesses.length > 0
                          ? <VialDisposeForm ctx={d.ctx} vial={v.id} label={b.batch_no} remaining={qty(v.remaining, i.unit)} depot={depotName(v.depot_id)} lapsed={v.lapsed}
                              witnesses={d.witnesses} pending={d.pendingVials.includes(v.id)} />
                          : !d.pendingVials.includes(v.id) && <p className="m-0 text-[0.88rem] text-[var(--label-2)]">Belum ada staf lain di cabang ini yang bisa menjadi saksi.</p>)}
                      </div>
                    ))}
                    {d.recalls[b.id] ? <RecallRecipients trace={d.recalls[b.id]} linkDispensing />
                      : b.state === "recalled" && d.stock.role === "pharmacist" && (
                        <Link href={`/stok/item/${id}?${new URLSearchParams({ ...(typeof q.cabang === "string" ? { cabang: q.cabang } : {}), lacak: b.id })}`}
                          className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Lacak penerima</Link>
                      )}
                    <BatchActions ctx={d.ctx} batch={b.id} state={b.state} vialItem={i.vial_size !== null} canHold={d.stock.can_hold && b.quantity > 0}
                      canOpen={d.stock.can_open_vial} openIn={openIn(b)} label={b.batch_no} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) },
        { id: "batas", label: "Batas Stok", content: (
          <div className="grid min-w-0 gap-3">
            <p className="m-0 tabular-nums">{i.level ? `Minimum ${qty(i.level.min_qty, i.unit)} · Target ${qty(i.level.target_qty, i.unit)}` : "Belum diatur untuk cabang ini."}</p>
            {d.stock.can_set_levels && <LevelForm ctx={d.ctx} item={i.id} branch={d.branch.id} min={i.level?.min_qty ?? null} target={i.level?.target_qty ?? null} unit={i.unit} />}
          </div>
        ) },
        { id: "data", label: "Data Item", content: (<div className="grid min-w-0 gap-6">{d.stock.can_edit_items ? (
          <div className="grid min-w-0 gap-6">
            <ItemForm ctx={d.ctx} value={{ id: i.id, unit: i.unit, vial_size: i.vial_size, opened_use_hours: i.opened_use_hours, storage: i.storage, registration_no: i.registration_no, high_value: i.high_value, active: i.active, material_class: d.cls }}
              unitLocked={i.batches.length > 0 || i.level !== null} />
            <ClassForm ctx={d.ctx} item={i.id} value={d.cls} />
          </div>
        ) : (
          <dl className="m-0 grid min-w-0 gap-1">
            <dt className="text-[var(--label-2)]">Satuan</dt><dd className="m-0">{i.unit}</dd>
            <dt className="text-[var(--label-2)]">Kelas bahan</dt><dd className="m-0">{CLASS_LABEL[d.cls] ?? d.cls}</dd>
            <dt className="text-[var(--label-2)]">Suhu simpan</dt><dd className="m-0">{STORAGE_LABEL[i.storage]}</dd>
            {i.vial_size !== null && <><dt className="text-[var(--label-2)]">Vial</dt><dd className="m-0">{`${qty(i.vial_size, i.unit)} · ${i.opened_use_hours} jam setelah dibuka`}</dd></>}
            {i.registration_no && <><dt className="text-[var(--label-2)]">Izin edar</dt><dd className="m-0">{i.registration_no}</dd></>}
          </dl>
        )}
          {/* PR-18 special list (HYG-AUDIT-22): shown to its readers; only the pharmacist may add (special_item_add) or retire a
              wrong mark (special_item_retire, HYG-AUDIT-25). */}
          {/* Both forms stay mounted in fixed slots so the one that just succeeded keeps its status notice when the
              revalidated page flips d.special (each form hides itself when it does not apply). */}
          {(d.special || d.stock.role === "pharmacist") && (
            <div className="grid min-w-0 gap-1">
              {d.special && <>
                <StatusBadge tone="danger" className="justify-self-start">Obat khusus</StatusBadge>
                <p className="m-0 text-[0.88rem] text-[var(--label-2)] [overflow-wrap:anywhere]">{`${d.special.reason} · tidak dapat diresepkan, diserahkan, atau dipakai di ruang tindakan`}</p>
              </>}
              {d.stock.role === "pharmacist" && <SpecialForm ctx={d.ctx} catalog={i.catalog_item_id} name={i.name} listed={!!d.special} />}
              {d.stock.role === "pharmacist" && <RetireSpecialForm ctx={d.ctx} catalog={i.catalog_item_id} name={i.name} listed={!!d.special} />}
            </div>
          )}
        </div>) },
      ]}
      timeline={d.card.map((m) => ({ at: m.created_at, label: `${MOVE_LABEL[m.kind]} ${m.quantity > 0 ? "+" : ""}${qty(m.quantity, i.unit)}`, detail: `Batch ${m.batch_no} · saldo batch ${qty(m.balance_after, i.unit)}` }))}
    />
  );
}

export default function ItemDetailPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}><Body {...props} /></Suspense>
    </main>
  );
}
