// Pembelian ▸ Utang (UX-52 ▸ Utang, 17:186, 19:142) without an open invoice: the invoices are @daftar/page.tsx. Under them, or beside them
// from t4, for money readers: the figures; uninvoiced receipts; expected
// credits from returns → Catat Nota Kredit; credit notes with their available amount → Terapkan (finance); per
// supplier the balance (open payable and net of unallocated payments). HYG-AUDIT-22: Batalkan reverses
// a payment or a credit note (finance) with a reason — never deleted (supplier_payable_reverse).
import type { Metadata } from "next";
import { Suspense } from "react";
import { ChooseRecord } from "../../../../components/templates/choose-record";
import { type DataColumn, DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadPayables } from "../data";
import { AllocateForm, ApplyCreditForm, CreditNoteForm, ReverseForm } from "../forms";
import { muted, wideRole } from "../frame";
import { Section } from "../../stok/frame";
import { canSee, date, invoiceNo, METHOD, qty, rp } from "../labels";
import { CreditRefundForm, WriteOffForm } from "./credit-forms";
import { PayableFigures } from "./figures";
import { nothing } from "./totals";

export const metadata: Metadata = { title: "Utang Pemasok · Pembelian" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
// The cards two beside each other already in the column beside the invoices (t4); a table of six columns and an odd last card take the row.
const PAIRS = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t4/page:grid-cols-2 @t4/page:[&>p]:col-span-full";
const ROW = "@t4/page:col-span-full";
const list = "m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0";

// One credit note, expected credit or payment: what it is and its amount, its facts, then what can be done with it.
function Entry({ title, amount, facts, cancelled, children }: { title: string; amount: number; facts: string[]; cancelled?: boolean; children?: React.ReactNode }) {
  return (
    <li className="grid min-w-0 gap-2 p-4">
      <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <ItemCell name={title} badge={cancelled && <StatusBadge tone="locked">Dibatalkan</StatusBadge>} code={facts.join(" · ")} />
        <span className="text-sm font-medium tabular-nums">{rp(amount)}</span>
      </span>
      {children}
    </li>
  );
}

// The same read as the list (cached), which says a refusal, a failure or that there is nothing yet.
async function load(searchParams: Props["searchParams"]) {
  const q = await searchParams;
  const d = await loadPayables(typeof q.cabang === "string" ? q.cabang : undefined).catch(() => null);
  return d?.kind === "ok" && canSee(d.p.role, "utang") && d.ov && !nothing(d.ov) ? { ...d, ov: d.ov } : null;
}

async function Figures({ searchParams }: Props) {
  const d = await load(searchParams);
  return d && <PayableFigures ov={d.ov} />;
}

async function Around({ searchParams }: Props) {
  const d = await load(searchParams);
  if (!d) return null;
  const o = d.ov;
  const names = new Map(d.p.branches.map((b) => [b.id, b.name]));
  const at = (x: { branch_id: string }) => (d.all ? [names.get(x.branch_id) ?? ""] : []);
  const cabang = <T extends { branch_id: string }>(): DataColumn<T>[] => (d.all ? [{ id: "cabang", label: "Cabang", cell: (x) => names.get(x.branch_id) ?? "" }] : []);
  const open = o.invoices.filter((i) => i.state === "open");
  // money goes to an invoice the owner does not hold up; a credit note goes to any: refused goods that went back are settled by it
  const openOf = (x: { supplier_id: string; branch_id: string }, credit = false) => open.filter((i) => i.supplier_id === x.supplier_id && i.branch_id === x.branch_id && (credit || !i.blocked)).map((i) => ({ id: i.id, label: `${invoiceNo(i.number)} · sisa ${rp(i.outstanding)}` }));
  const shown = [o.expected_credits.length > 0 && "ditunggu", o.credit_notes.length > 0 && "kredit", o.credit_refunds.length > 0 && "kembali", o.written_off.length > 0 && "dihapus",
    o.payments.length > 0 && "bayar", o.balances.length > 1 && "saldo"].filter(Boolean);
  const wide = (id: string) => (shown.length % 2 === 1 && shown.at(-1) === id ? ROW : undefined);
  return (
    <div data-slot="card-pairs" className={PAIRS}>
      {o.uninvoiced.length > 0 && (
        <Section id="utang-belum" className={ROW} title={`Belum difakturkan (${o.uninvoiced.length})`} description="Barang sudah datang, tetapi faktur pemasoknya belum dicatat.">
          <DataTable caption="Penerimaan belum difakturkan" rows={o.uninvoiced} rowKey={(u) => u.receipt_id} columns={[
            { id: "barang", label: "Barang", cell: (u) => <ItemCell name={u.item} code={`Batch ${u.batch_no}`} /> },
            { id: "pemasok", label: "Pemasok", cell: (u) => u.supplier_name },
            ...cabang<(typeof o.uninvoiced)[number]>(),
            { id: "tanggal", label: "Diterima", cell: (u) => date(u.received_at) },
            { id: "jumlah", label: "Jumlah", numeric: true, cell: (u) => `${qty(u.quantity)} ${u.unit}` },
            { id: "nilai", label: "Nilai", numeric: true, cell: (u) => rp(u.grni) },
          ]} />
        </Section>
      )}
      {o.expected_credits.length > 0 && (
        <Section id="utang-ditunggu" className={wide("ditunggu")} title={`Nota kredit ditunggu (${o.expected_credits.length})`} description="Pemasok belum mengirim nota kredit untuk retur ini.">
          <ul className={list}>
            {o.expected_credits.map((e) => {
              const label = `${e.supplier_name} retur ${date(e.created_at)}`;
              return (
                <Entry key={e.return_id} title={e.supplier_name} amount={e.amount} facts={[...at(e), `Retur ${date(e.created_at)}`, ...(e.uncosted ? ["tanpa nilai pokok"] : [])]}>
                  {d.p.can_invoice && <CreditNoteForm ctx={d.ctx} branch={wideRole(d.p.role) ? e.branch_id : null} ret={e.return_id} supplier={e.supplier_id} label={label} amount={Number(e.amount)} today={o.today} />}
                  {/* 0256: finance asks to give it up and the owner decides; an owner does it alone */}
                  {e.write_off_waiting ? <p className={muted}>Permintaan hapus tagihan ini menunggu keputusan Owner di Persetujuan.</p>
                    : (d.p.can_pay || d.p.role === "owner") && <WriteOffForm ctx={d.ctx} ret={e.return_id} label={label} amount={Number(e.amount)} owner={d.p.role === "owner"} />}
                </Entry>
              );
            })}
          </ul>
        </Section>
      )}
      {o.credit_notes.length > 0 && (
        <Section id="utang-kredit" className={wide("kredit")} title={`Nota kredit (${o.credit_notes.length})`} description="Potongan dari pemasok yang bisa dipakai untuk membayar faktur.">
          <ul className={list}>
            {o.credit_notes.map((c) => (
              <Entry key={c.id} title={`${c.supplier_name} · ${c.number}`} amount={c.amount} cancelled={c.state === "reversed"} facts={c.state === "reversed" ? at(c) : [...at(c), `Tersedia ${rp(c.available)}`]}>
                {/* stays when the credit is used up: it still has to say that it was applied */}
                {d.p.can_pay && c.state === "live" && <ApplyCreditForm ctx={d.ctx} credit={c.id} invoices={Number(c.available) > 0 ? openOf(c, true) : []} />}
                {d.p.can_pay && c.state === "live" && Number(c.available) > 0 && openOf(c, true).length === 0 && <p className={muted}>Semua faktur pemasok ini sudah lunas, jadi belum ada yang bisa dipotong.</p>}
                {d.p.can_pay && c.state === "live" && Number(c.available) > 0 && <CreditRefundForm ctx={d.ctx} credit={c.id} label={`${c.supplier_name} ${c.number}`} available={Number(c.available)} today={o.today} />}
                {d.p.can_pay && c.state === "live" && (
                  <ReverseForm ctx={d.ctx} kind="credit_note" id={c.id} label={`nota kredit ${c.number}`} amount={Number(c.amount)}
                    effect="Faktur yang dipotong nota kredit ini menjadi belum lunas lagi." />
                )}
              </Entry>
            ))}
          </ul>
        </Section>
      )}
      {o.credit_refunds.length > 0 && (
        <Section id="utang-kembali" className={wide("kembali")} title={`Uang kembali dari pemasok (${o.credit_refunds.length})`} description="Nota kredit yang dibayar pemasok lewat transfer.">
          <ul className={list}>
            {o.credit_refunds.map((r) => (
              <Entry key={r.id} title={`${r.supplier_name} · ${r.number}`} amount={r.amount} cancelled={r.state === "reversed"} facts={[...at(r), date(r.received_on), `referensi ${r.reference}`]}>
                {d.p.can_pay && r.state === "live" && <ReverseForm ctx={d.ctx} kind="credit_refund" id={r.id} label={`uang kembali ${r.supplier_name} ${r.reference}`} amount={Number(r.amount)} effect="Sisa nota kreditnya bertambah lagi." />}
              </Entry>
            ))}
          </ul>
        </Section>
      )}
      {o.written_off.length > 0 && (
        <Section id="utang-dihapus" className={wide("dihapus")} title={`Tagihan ke pemasok yang dihapus (${o.written_off.length})`} description="Bila nota kreditnya tetap datang, catat di sini. Kerugiannya dibatalkan sebesar nota itu.">
          <ul className={list}>
            {o.written_off.map((e) => (
              <Entry key={e.return_id} title={e.supplier_name} amount={e.amount} facts={[...at(e), `Retur ${date(e.created_at)}`, `Dihapus ${date(e.closed_at)}`, e.reason]}>
                {d.p.can_pay && <CreditNoteForm ctx={d.ctx} branch={wideRole(d.p.role) ? e.branch_id : null} ret={e.return_id} supplier={e.supplier_id} label={`${e.supplier_name} retur ${date(e.created_at)}`} amount={Number(e.amount)} today={o.today} />}
              </Entry>
            ))}
          </ul>
        </Section>
      )}
      {o.payments.length > 0 && (
        <Section id="utang-bayar" className={wide("bayar")} title={`Pembayaran (${o.payments.length})`} description="Pembayaran yang sudah dicatat.">
          <ul className={list}>
            {o.payments.map((p) => (
              <Entry key={p.id} title={p.supplier_name} amount={p.amount} cancelled={p.state === "reversed"}
                facts={[...at(p), date(p.paid_on), METHOD[p.method], ...(p.reference ? [`referensi ${p.reference}`] : []), ...(Number(p.unallocated) > 0 ? [`belum dipakai ${rp(p.unallocated)}`] : [])]}>
                {/* HYG-AUDIT-46: finance allocates the unallocated remainder (uang muka) to an open invoice of the supplier. */}
                {d.p.can_pay && p.state === "live" && <AllocateForm ctx={d.ctx} payment={p.id} unallocated={Number(p.unallocated)} invoices={openOf(p)} />}
                {d.p.can_pay && p.state === "live" && (
                  <ReverseForm ctx={d.ctx} kind="payment" id={p.id} label={`pembayaran ${p.supplier_name} ${date(p.paid_on)}`} amount={Number(p.amount)}
                    effect="Yang dibatalkan hanya catatannya, uangnya tidak ikut kembali dari pemasok. Fakturnya menjadi belum lunas lagi." />
                )}
              </Entry>
            ))}
          </ul>
        </Section>
      )}
      {o.balances.length > 1 && (
        <Section id="utang-saldo" className={wide("saldo")} title={`Saldo per pemasok (${o.balances.length})`} description="Yang masih harus dibayar dan yang bisa dipotong.">
          <DataTable caption="Saldo per pemasok" from="32em" rows={o.balances} rowKey={(b) => b.supplier_id} columns={[
            { id: "pemasok", label: "Pemasok", cell: (b) => <ItemCell name={b.supplier_name} /> },
            { id: "utang", label: "Utang", numeric: true, cell: (b) => rp(b.open_payable) },
            { id: "muka", label: "Uang muka", numeric: true, cell: (b) => rp(b.unallocated_payments) },
            { id: "kredit", label: "Sisa nota kredit", numeric: true, cell: (b) => rp(b.available_credits) },
          ]} />
        </Section>
      )}
      <p className={muted}>Catatan yang salah dibatalkan dengan alasan, tidak dihapus. Yang sudah selesai tampil di sini bila dicatat dalam 90 hari terakhir. Halaman fakturnya tetap dapat dibuka.</p>
    </div>
  );
}

export default function UtangPage(props: Props) {
  return (
    <>
      <ChooseRecord title="Pilih faktur" text="Rincian faktur, bukti, dan pembayarannya muncul di sini.">
        <Suspense fallback={null}><Figures {...props} /></Suspense>
      </ChooseRecord>
      <Suspense fallback={null}><Around {...props} /></Suspense>
    </>
  );
}
