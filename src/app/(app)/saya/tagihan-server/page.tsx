// Saya › Tagihan Server (UX-49, 17 :88, 19 :185, 07 :67; T-103 increment 2): the vendor's monthly server-fee invoices of this clinic, what is
// still payable, credits applied, how to pay (0331): bank transfer to the account two people of the vendor approved, or QRIS / VA through the
// vendor's AutoLaris account where the port exists and the vendor carries its cost (Q-16); the clinic's PPh 23 choice and slip (owner, finance).
// Admin Pusat and the auditor read. An invoice is paid only by a confirmed AutoLaris settlement (Q-13) or a transfer a second person confirmed.
// States: loading, empty, error, success (?ok=), blocked, permission.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { FormNotice } from "../../../../components/ui/form-notice";
import { buttonVariants } from "../../../../components/ui/button";
import { CopyText } from "../../../../components/ui/copy-text";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { channels, type TenantInvoice, type TenantView } from "../../../../modules/vendor/billing/billing";
import { billingPort } from "../../../../modules/vendor/billing/server-port";
import { loadTagihanServer, type TagihanServer } from "./data";
import { BatalPotongForm, BayarForm, BuktiPotongForm, PotongForm } from "./forms";
import { ATTEMPT, CHANNEL, CREDIT, day, INVOICE, period, rupiah, when } from "./labels";
import { QrisCode } from "./qris";

export const metadata: Metadata = { title: "Tagihan Server" };
const TITLE = "Tagihan Server";
const panel = "grid min-w-0 gap-4 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6";
const card = "grid min-w-0 gap-2 rounded-lg border border-border p-3 text-sm";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
// BR-4: the fee covers the use of the system; Meta bills the WhatsApp messages to the clinic itself.
const COVERS = "Biaya server bulanan. Biaya pesan WhatsApp ditagih Meta langsung ke klinik.";
type SP = Record<string, string | string[] | undefined>;
const DONE: Record<string, string> = {
  dibuat: "Instruksi pembayaran dibuat. Selesaikan pembayaran sebelum batas waktu.",
  menunggu: "Pembayaran sedang menunggu kepastian dari AutoLaris. Statusnya diperbarui otomatis.",
  gagal: "AutoLaris menolak pembuatan pembayaran. Coba metode lain.",
};

const cost = (c: { tipe_admin: string; admin: string | number }, amount: number) => (c.tipe_admin === "persen" ? (amount * (Number(c.admin) || 0)) / 100 : Number(c.admin) || 0);
// Who confirmed the money, by the real way it came in (V2).
const proof = (p: TenantInvoice["payments"]) => {
  const transfer = p.some((x) => x.method === "transfer");
  return p.some((x) => x.method !== "transfer") ? (transfer ? "Dikonfirmasi AutoLaris dan KlinikMu." : "Dikonfirmasi AutoLaris.") : "Dikonfirmasi KlinikMu dari mutasi bank.";
};
const percent = (bp: number) => `${(bp / 100).toLocaleString("id-ID")}%`;

function CaraBayar({ account, online }: { account: TenantView["bank_account"]; online: boolean }) {
  if (!account) {
    return <BlockedState reason={online ? "Transfer bank belum tersedia" : "Cara membayar belum tersedia"}
      unblock={`${online ? "Bayar lewat QRIS atau VA di tagihan" : "Hubungi KlinikMu untuk cara membayar"}. Jangan transfer ke nomor rekening yang tidak tertulis di halaman ini`} />;
  }
  return (
    <section className={panel} aria-labelledby="cara-bayar">
      <h2 id="cara-bayar" className="m-0 text-base font-semibold text-foreground">Cara Membayar</h2>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <p className="m-0 text-sm text-muted-foreground">{`Transfer ke ${account.bank}`}</p>
          <p className="m-0 text-lg font-semibold tabular-nums [overflow-wrap:anywhere]">{account.number.replace(/(\d{4})(?=\d)/g, "$1 ")}</p>
          <p className="m-0 text-sm [overflow-wrap:anywhere]">{`atas nama ${account.holder}`}</p>
        </div>
        <CopyText text={account.number} name="Nomor rekening" label="Salin Nomor" />
      </div>
      <p className={muted}>{`Tulis nomor tagihan di berita transfer. Tagihan menjadi lunas setelah KlinikMu menemukan transfernya di mutasi bank.${online ? " Bisa juga lewat QRIS atau VA di tiap tagihan." : ""}`}</p>
    </section>
  );
}

// PPh 23 of one bill (V3): the choice, what is awaited and until when, the slip.
function Potong({ d, i, today, open }: { d: TagihanServer; i: TenantInvoice; today: string; open: boolean }) {
  const h = i.withholding;
  const bill = { ctx: d.ctx, invoice: i.id, number: i.number };
  if (!h) {
    // a paid bill keeps the offer for three months: the slip belongs to a payment of last month at the latest
    const recent = i.state === "issued" || (i.state === "paid" && Date.parse(today) - Date.parse(i.issue_date) <= 92 * 86_400_000);
    if (!d.can_pay || d.withholding_rate_bp === null || open || !recent) return null;
    return <PotongForm {...bill} rate={percent(d.withholding_rate_bp)} amount={Math.round((i.amount * d.withholding_rate_bp) / 10_000)} paid={i.state === "paid"} />;
  }
  const slip = h.slip;
  const send = !slip || slip.state === "rejected";
  return (
    <section className={card} aria-label={`PPh 23 ${i.number}`}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p className="m-0 font-medium">{`PPh 23 ${percent(h.rate_bp)}: ${rupiah(h.amount)}`}</p>
        <StatusBadge tone={slip?.state === "accepted" ? "success" : slip?.state === "rejected" || h.lapsed ? "danger" : "warning"}>
          {slip?.state === "accepted" ? "Bukti potong diterima" : slip?.state === "submitted" ? "Bukti potong diperiksa" : slip?.state === "rejected" ? "Bukti potong ditolak" : h.lapsed ? "Bukti potong belum datang" : "Menunggu bukti potong"}
        </StatusBadge>
      </div>
      {slip && <p className={muted}>{`Nomor ${slip.number}, ${day(slip.date)}, ${rupiah(slip.amount)}.${slip.reason ? ` Alasan: ${slip.reason}.` : ""}`}</p>}
      {send && <p className={muted}>{h.lapsed ? "Batas waktunya lewat, jadi bagian ini kembali menjadi sisa tagihan. Bukti yang datang terlambat tetap bisa dikirim."
        : h.expected_by && h.ends_on ? `Kirim paling lambat ${day(h.expected_by)}. Bila belum ada pada ${day(h.ends_on)}, bagian ini kembali menjadi sisa tagihan.`
        : "Bayar bagian lainnya dulu, lalu kirim bukti potong setelah PPh disetor."}</p>}
      {send && d.can_pay && (
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <BuktiPotongForm {...bill} amount={h.amount} today={today} />
          <BatalPotongForm {...bill} withholding={h.id} />
        </div>
      )}
    </section>
  );
}

async function Content({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const r = await loadTagihanServer();
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "tagihan server", page: "/saya/tagihan-server" }} />;
  const d = r.d;
  const done = typeof sp.ok === "string" && Object.hasOwn(DONE, sp.ok) ? DONE[sp.ok] : undefined;
  if (d.invoices.length === 0) {
    return <ListPage as="section" title={TITLE} subtitle={COVERS} state={{ kind: "empty", message: "Belum ada tagihan biaya server. Tagihan pertama terbit setelah klinik mulai beroperasi, lalu setiap tanggal 1." }} />;
  }
  const payable = d.can_pay && d.portAvailable && d.payment_available;
  const port = payable ? billingPort() : null;
  const list = port ? await channels(port) : [];
  // the channel that costs KlinikMu least comes first: a flat VA fee before the QRIS percentage once the bill is large (V5)
  const offered = (amount: number) => [...list].sort((a, b) => cost(a, amount) - cost(b, amount)).map((c) => c.channel_code);
  const now = new Date().getTime();
  const today = new Date(now).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const unpaid = d.invoices.filter((i) => i.state === "issued" && i.outstanding > 0);
  return (
    <ListPage as="section" title={TITLE} subtitle={COVERS} state={{ kind: "rows" }}>
      {/* The provider refused: not a green message. */}
      {done && <FormNotice answer={sp.ok === "gagal" ? { error: done } : { ok: done }} />}
      {d.invoices.some((i) => i.state === "issued") && <CaraBayar account={d.bank_account} online={payable} />}
      {unpaid.length > 1 && <p className="m-0 text-sm font-medium">{`${unpaid.length} tagihan belum lunas, jumlahnya ${rupiah(unpaid.reduce((n, i) => n + i.outstanding, 0))}.`}</p>}
      {d.credit_balance > 0 && <p className="m-0 text-sm font-medium">{`Saldo di KlinikMu: ${rupiah(d.credit_balance)} (dipakai otomatis saat ada tagihan yang harus dibayar).`}</p>}
      <ul className="m-0 grid list-none gap-4 p-0" aria-label="Daftar tagihan server">
        {d.invoices.map((i) => {
          const st = INVOICE[i.state] ?? INVOICE.issued;
          const open = i.attempts.find((a) => ["creating", "pending", "unknown"].includes(a.state));
          // the deadline of the provider does not end an attempt, only its answer does (DEC-114): the way on is a transfer or KlinikMu (0661)
          const late = open !== undefined && Date.parse(open.expires_at) < now;
          return (
            <li key={i.id} className={panel}>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <h2 className="m-0 text-base font-semibold text-foreground [overflow-wrap:anywhere]">{`${period(i.period)} · ${i.number}`}</h2>
                <div className="flex min-w-0 flex-wrap items-center gap-3">
                  <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                  <Link prefetch={false} href={`/saya/tagihan-server/cetak/${i.id}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")} aria-label={`Cetak tagihan ${i.number}`}>Cetak</Link>
                </div>
              </div>
              <dl className="m-0 grid min-w-0 gap-x-12 gap-y-2 text-sm min-[1180px]:grid-cols-2 [&_dt]:text-muted-foreground">
                {d.billNames[i.id] && <div className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt>Terbit atas nama</dt><dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{d.billNames[i.id]}</dd></div>}
                <div className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt>Terbit</dt><dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{day(i.issue_date)}</dd></div>
                <div className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt>Jatuh tempo</dt><dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{day(i.due_date)}</dd></div>
                <div className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt>Masa layanan</dt><dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{`${day(i.service_from)} – ${day(i.service_to)}`}</dd></div>
                <div className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt>Biaya bulanan</dt><dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{rupiah(i.fee_amount)}</dd></div>
                {i.kind === "first" && (
                  <div className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt>Prorata bulan pertama</dt>
                    <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{`${i.proration.days} dari ${i.proration.days_in_month} hari`}</dd></div>
                )}
                <div className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt>Jumlah</dt><dd className="m-0 min-w-0 tabular-nums [overflow-wrap:anywhere]">{rupiah(i.amount)}</dd></div>
                {i.vat > 0 && <div className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt>PPN</dt><dd className="m-0 min-w-0 tabular-nums [overflow-wrap:anywhere]">{rupiah(i.vat)}</dd></div>}
                {i.credits.map((cr, k) => (
                  <div key={k} className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt>{CREDIT[cr.kind] ?? cr.kind}</dt><dd className="m-0 min-w-0 tabular-nums [overflow-wrap:anywhere]">{`− ${rupiah(cr.amount)}`}</dd></div>
                ))}
                <div className="flex min-w-0 flex-wrap justify-between gap-x-3 font-semibold min-[1180px]:col-start-2 [&>dt]:text-foreground"><dt>Sisa tagihan</dt><dd className="m-0 min-w-0 tabular-nums [overflow-wrap:anywhere]">{rupiah(i.outstanding)}</dd></div>
                {i.payable !== i.outstanding && <div className="flex min-w-0 flex-wrap justify-between gap-x-3 font-semibold min-[1180px]:col-start-2 [&>dt]:text-foreground"><dt>Dibayar sekarang</dt><dd className="m-0 min-w-0 tabular-nums [overflow-wrap:anywhere]">{rupiah(i.payable)}</dd></div>}
              </dl>
              <p className={muted}>{i.tax_invoice ? `Faktur pajak ${i.tax_invoice.number}, ${day(i.tax_invoice.date)}.` : i.vat_status === "pkp" ? "Faktur pajak menyusul dari KlinikMu. Tagihan ini bukan faktur pajak." : "Bukan faktur pajak."}</p>
              {i.transfers.length > 0 && <p className="m-0 text-sm">{i.transfers.map((t) => `Transfer ${rupiah(t.amount)} tanggal ${day(t.received_on)} sedang dicocokkan KlinikMu.`).join(" ")}</p>}
              {i.attempts.length > 0 && (
                <ul className="m-0 grid list-none gap-2 p-0" aria-label={`Pembayaran ${i.number}`}>
                  {i.attempts.map((a) => {
                    const past = a.state === "pending" && Date.parse(a.expires_at) < now;
                    return (
                    <li key={a.id} className={card}>
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">{`${CHANNEL[a.channel] ?? a.channel} · ${a.reff_id}`}</span>
                        <span className={muted}>{past ? "Batas bayar lewat · menunggu kepastian dari AutoLaris" : (ATTEMPT[a.state] ?? a.state)}</span>
                      </div>
                      {a.state === "pending" && !past && a.instruction && (
                        <div className="grid min-w-0 content-start gap-1">
                          {a.instruction.virtual_account && (
                            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                              <p className="m-0 min-w-0 [overflow-wrap:anywhere]">{`Nomor VA: ${a.instruction.virtual_account}`}</p>
                              <CopyText text={a.instruction.virtual_account} name="Nomor VA" label="Salin Nomor" size="sm" />
                            </div>
                          )}
                          {a.instruction.payment_code && (
                            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                              <p className="m-0 min-w-0 [overflow-wrap:anywhere]">{`Kode bayar: ${a.instruction.payment_code}`}</p>
                              <CopyText text={a.instruction.payment_code} name="Kode bayar" label="Salin Kode" size="sm" />
                            </div>
                          )}
                          {a.instruction.qr && <QrisCode payload={a.instruction.qr} label={`Kode QRIS untuk ${i.number}`} />}
                          {a.instruction.url && /^https:\/\//.test(a.instruction.url) && <a href={a.instruction.url} rel="noopener noreferrer" className={cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline")}>Buka halaman pembayaran</a>}
                          <p className={muted}>{`Total dibayar ${rupiah(a.total ?? a.amount)}, tanpa biaya tambahan. Bayar sebelum ${when(a.expires_at)}.`}</p>
                        </div>
                      )}
                    </li>
                    );
                  })}
                </ul>
              )}
              {i.payments.length > 0 && (
                <section aria-label={`Bukti pembayaran ${i.number}`} className={card}>
                  <p className="m-0 font-medium">Bukti Pembayaran</p>
                  {i.payments.map((p, k) => (
                    <p key={k} className="m-0 [overflow-wrap:anywhere]">{`${p.method === "transfer" ? day(p.settled_at) : when(p.settled_at)} · ${rupiah(p.amount)} · ${p.method === "transfer" ? "Transfer bank" : CHANNEL[p.channel ?? ""] ?? p.channel} · ${p.reff_id}`}</p>
                  ))}
                  <p className={muted}>{`${proof(i.payments)} Bukti ini bukan faktur pajak.`}</p>
                </section>
              )}
              <Potong d={d} i={i} today={today} open={open !== undefined} />
              {i.state === "issued" && i.payable > 0 && payable && !open && (
                <BayarForm ctx={d.ctx} invoice={i.id} number={i.number} channels={offered(i.payable)} payable={i.payable} />
              )}
              {i.state === "issued" && late && <p className={muted}>{`Batas bayar pembayaran sebelumnya sudah lewat, tetapi hasilnya masih menunggu kepastian dari AutoLaris; pembayaran baru belum bisa dibuat. ${
                d.bank_account ? "Bila belum membayar, pakai transfer bank di halaman ini. Bila sudah membayar, hubungi KlinikMu." : "Hubungi KlinikMu."}`}</p>}
              {i.state === "issued" && !late && open?.state === "unknown" && <p className={muted}>Pembayaran sebelumnya menunggu kepastian dari AutoLaris; pembayaran baru belum bisa dibuat.</p>}
            </li>
          );
        })}
      </ul>
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} state={{ kind: "loading" }}><LoadingList /></ListPage>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
