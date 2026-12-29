// Konsol Vendor › Tagihan Server › Klinik (UX-43; T-103 increment 2): fee versions, invoices (proration, VAT, outstanding), AutoLaris
// attempts (state, rc, Advice interpretations — never the provider's text, body or payment instruction), credits, review items and the
// billing requests with their actions. No patient data (PR-60); vendor- and tenant-entered strings are React text only.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CardNote, SectionCard } from "../../../../components/dashboard/section-card";
import { Facts } from "../../../../components/templates/facts";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { Notice } from "../../../../components/ui/notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { billingDetail, type BillingReview, type ConsoleInvoice, type PlannedBill } from "../../../../modules/vendor/billing/console";
import { NO_NAME } from "../../../../modules/vendor/home/labels";
import { clinicNames } from "../../../../modules/vendor/tenants/names";
import { consoleGate, vendorPool } from "../../_lib/server";
import { ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen, tenantViews } from "../../_lib/shell";
import { IN_TEXT, LINK, MUTED, RECORD, ROW_HEAD, ROW_NAME, ROWS, TEXT } from "../../tenant/parts";
import { STATE, type State } from "../../tenant/tenant-list";
import { FeeChangeForm, IssueButton, MoneyDecision, NoteForm, RequestActions, ReviewForm, TaxInvoiceForm, TransferForm, WaiverForm } from "../billing-actions";
import { SETTINGS_HREF } from "../pengaturan/labels";
import { ADVICE, applied, ATTEMPT, CREDIT, day, DEFAULT_MONTHLY_FEE, INVOICE, notApplied, period, REMINDER, REQUEST, REQUEST_STATE, REVIEW, rupiah, SLIP, STANDS, TRANSFER, when } from "../labels";

export const metadata: Metadata = { title: "Tagihan Klinik" };

const HREF = "/vendor/tagihan";
const ROW = "grid min-w-0 scroll-mt-20 grid-cols-[minmax(0,1fr)] gap-3"; // one bill, review or request in its card
const PART = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 border-t border-border pt-3"; // a payment, a transfer or a slip under its bill
const PARTS = "m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-3 p-0";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type SP = Record<string, string | string[] | undefined>;
const HELD = "\\d+ tagihan tertahan: keputusan pajak belum lengkap\\.";
const ISSUE = new RegExp(`^(\\d+ tagihan diterbitkan\\.( ${HELD})?|${HELD}|Tidak ada tagihan yang jatuh waktu terbit\\.)$`);
const DONE = new Set(["Pengajuan perubahan biaya dikirim.", "Pengajuan pembebasan dikirim.", "Pengajuan disetujui.", "Pengajuan ditolak.", "Pengajuan dibatalkan.",
  "Referensi dukungan dicatat.", "Transfer dicatat. Menunggu konfirmasi Pemilik Platform.", "Transfer dikonfirmasi.", "Transfer ditolak.", "Faktur pajak dicatat.",
  "Bukti potong diterima.", "Bukti potong ditolak.", "Tinjauan ditutup.", "Tinjauan dibuka lagi."]);
const percent = (bp: number) => `${(bp / 100).toLocaleString("id-ID")}%`;
// "Desember 2026, 8 dari 31 hari, Rp258.065 + PPN Rp28.387": what Terbitkan Tagihan would make for one month.
const planned = (b: PlannedBill) => `${period(b.period)}, ${b.days === b.days_in_month ? "sebulan penuh" : `${b.days} dari ${b.days_in_month} hari`}, ${rupiah(b.amount)}${
  b.vat ? ` + PPN ${rupiah(b.vat)}` : b.vat === 0 ? " tanpa PPN" : ""}`;

// What another person must still look at on one bill: money by transfer, the clinic's PPh 23 slip, the Coretax invoice number.
function MoneyParts({ i, finance, po, today }: { i: ConsoleInvoice; finance: boolean; po: boolean; today: string }) {
  const h = i.withholding;
  const slip = h?.slip;
  return (
    <>
      {i.transfers.length > 0 && (
        <ul className={PARTS} aria-label={`Transfer bank ${i.number}`}>
          {i.transfers.map((t) => (
            <li key={t.id} className={PART} data-transfer={t.state}>
              <div className={ROW_HEAD}><p className={ROW_NAME}>{`Transfer ${rupiah(t.amount)}`}</p><StatusBadge tone={(TRANSFER[t.state] ?? TRANSFER.recorded).badgeTone}>{(TRANSFER[t.state] ?? TRANSFER.recorded).label}</StatusBadge></div>
              <p className={MUTED}>{`Masuk ${day(t.received_on)} dari ${t.sender}, referensi ${t.reference}. Dicatat ${t.recorded_by ?? "tim KlinikMu"}${t.decided_by ? `, diputuskan ${t.decided_by}` : ""}.${t.decision_reason ? ` Alasan: ${t.decision_reason}.` : ""}`}</p>
              {t.state === "recorded" && (po && !t.mine
                ? <MoneyDecision action="billing-transfer-decide" id={t.id} yes="Konfirmasi" no="Tolak" done={["Transfer dikonfirmasi.", "Transfer ditolak."]}
                  question={`Transfer ${rupiah(t.amount)} dengan referensi ${t.reference} sudah Anda lihat di mutasi bank? Setelah dikonfirmasi, tagihan ${i.number} berkurang dan tidak bisa dikembalikan.`} />
                : <p className={MUTED}>{t.mine ? "Anda yang mencatat. Pemilik Platform lain yang mengonfirmasi." : "Menunggu Pemilik Platform."}</p>)}
            </li>
          ))}
        </ul>
      )}
      {h && (
        <div className={PART} data-withholding>
          <div className={ROW_HEAD}><p className={ROW_NAME}>{`Klinik memotong PPh 23 ${percent(h.rate_bp)}: ${rupiah(h.amount)}`}</p>
            {slip ? <StatusBadge tone={(SLIP[slip.state] ?? SLIP.submitted).badgeTone}>{(SLIP[slip.state] ?? SLIP.submitted).label}</StatusBadge>
              : <StatusBadge tone={h.lapsed ? "danger" : "warning"}>{h.lapsed ? "Bukti potong tidak datang" : "Menunggu bukti potong"}</StatusBadge>}</div>
          {slip ? (
            <>
              <p className={TEXT}>{`Nomor ${slip.number}, tanggal ${day(slip.date)}, nominal ${rupiah(slip.amount)}.${slip.reason ? ` Alasan: ${slip.reason}.` : ""}`}</p>
              <a className={LINK} href={`/vendor/tagihan/bukti-potong/${slip.id}`} download>{`Unduh ${slip.file_name}`}</a>
              {slip.state === "submitted" && finance && <MoneyDecision action="billing-slip-decide" id={slip.id} yes="Terima Bukti Potong" no="Tolak" done={["Bukti potong diterima.", "Bukti potong ditolak."]}
                question={`Nomor, nominal, dan NPWP KlinikMu di bukti potong sudah cocok? ${rupiah(slip.amount)} dihitung sebagai bagian yang sudah dibayar.`} />}
            </>
          ) : (
            <p className={MUTED}>{h.lapsed ? "Batas waktunya lewat, jadi bagian ini kembali menjadi sisa tagihan biasa. Bukti yang datang terlambat tetap bisa diterima."
              : h.expected_by && h.ends_on ? `Ditunggu sampai ${day(h.expected_by)}. Bila belum ada pada ${day(h.ends_on)}, bagian ini kembali menjadi sisa tagihan.` : "Batas waktu dihitung setelah sisa tagihan lainnya dibayar."}</p>
          )}
        </div>
      )}
      {i.tax_invoice && <p className={MUTED}>{`Faktur pajak ${i.tax_invoice.number}, ${day(i.tax_invoice.date)}.`}</p>}
      {finance && (i.state === "issued" || i.state === "paid") && (
        <Disclosure summary={i.state === "paid" ? "Catat transfer lebih" : "Catat transfer bank"}>
          <div className="pt-2"><TransferForm invoiceId={i.id} number={i.number} payable={i.payable} today={today} /></div>
        </Disclosure>
      )}
      {finance && i.vat_status === "pkp" && (
        <Disclosure summary={i.tax_invoice ? "Ganti nomor faktur pajak" : "Catat nomor faktur pajak"}>
          <div className="pt-2"><TaxInvoiceForm invoiceId={i.id} number={i.number} today={today} /></div>
        </Disclosure>
      )}
    </>
  );
}
const nextMonth = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const y = Number(p.year); const m = Number(p.month);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

export default async function TagihanDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!UUID.test(id)) notFound();
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  // The page rule is the menu rule (19 §3): a role without Tagihan Server gets the permission state inside the console, before the
  // reader runs; RefusedScreen stays for gate-level refusals.
  const permission = () => (
    <ConsoleShell user={gate.user} current={HREF}>
      <PermissionState title="Tagihan Server" href={HREF} />
    </ConsoleShell>
  );
  if (!mayOpen(gate.user.roles, HREF)) return permission();
  const r = await billingDetail(await vendorPool(), gate.caller, id);
  if (!r.ok && r.code === "ERR_NOT_FOUND") notFound();
  if (!r.ok && r.reason === "role_not_held") return permission();
  if (!r.ok) return <RefusedScreen reason={r.reason ?? "forbidden"} />;
  const d = r.data;
  const nm = await clinicNames(await vendorPool(), gate.caller, id);
  const billName = nm.ok ? nm.data.bills : {}; // bills issued to an earlier name of the clinic (0554)
  const roles = gate.user.roles;
  const finance = roles.includes("vendor_finance");
  const po = roles.includes("platform_owner");
  const done = typeof sp.ok === "string" && (DONE.has(sp.ok) || ISSUE.test(sp.ok)) ? sp.ok : undefined;
  const open = d.invoices.filter((i) => i.state === "issued" && i.outstanding > 0);
  const name = d.tenant.name ?? NO_NAME;
  const state = STATE[d.tenant.state as State];
  const now = new Date();
  const today = now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  // What a review is about: the payment attempt and its bill. A review about tax names its month instead.
  const attempts = new Map(d.invoices.flatMap((i) => i.attempts.map((a) => [a.id, { i, a }] as const)));
  const toReview = d.reviews.filter((v) => v.step % 2 === 0);
  const reviewDone = d.reviews.filter((v) => v.step % 2 === 1);
  // Every form is folded but one: the work this clinic asks for first, a review that can be closed, else the payment AutoLaris must still explain.
  const firstOpen = finance ? (toReview.find((v) => !v.stands)?.id ?? d.invoices.flatMap((i) => i.attempts).find((a) => a.state === "unknown")?.id) : undefined;
  // The oldest bill somebody must still pay, late from the day after its due date (as `oldest` and `late_days` of the list). Only a PPh 23 slip to wait for is not late.
  const dueFirst = open.filter((i) => i.payable > 0).map((i) => i.due_date).sort()[0];
  const lateDays = dueFirst ? Math.max(Math.round((Date.parse(today) - Date.parse(dueFirst)) / 86_400_000), 0) : 0;
  const sum = (of: "outstanding" | "payable") => open.reduce((n, i) => n + i[of], 0);
  const waitingRequests = d.requests.filter((q) => q.state === "pending").length;
  const billCard = (i: ConsoleInvoice) => {
    const st = INVOICE[i.state] ?? INVOICE.issued;
    return (
      <li key={i.id} id={`tagihan-${i.id}`} className={ROW}>
        <div className={ROW_HEAD}><p className={ROW_NAME}>{`${period(i.period)} · ${i.number}`}</p><StatusBadge tone={st.badgeTone}>{st.label}</StatusBadge></div>
        <Link prefetch={false} className={`${LINK} -my-2 justify-self-start text-sm`} href={`/vendor/tagihan/${d.tenant.id}/cetak/${i.id}`}>{`Cetak tagihan ${i.number}`}</Link>
        {/* When and how much, then what the bill comes to: two short columns where the card has room. */}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-2 text-sm @min-[44em]:grid-cols-2">
          <Facts rows={[
            billName[i.id] && ["Terbit atas nama", billName[i.id]],
            ["Terbit", day(i.issue_date)],
            ["Jatuh tempo", day(i.due_date)],
            ["Biaya bulanan", `${rupiah(i.fee_amount)}${i.fee_source === "default" ? " (standar)" : ""}`],
            i.kind === "first" && ["Prorata", `${i.proration.days} dari ${i.proration.days_in_month} hari`],
          ]} />
          <Facts rows={[
            ["Jumlah", rupiah(i.amount)],
            ["PPN", i.vat_status === "non_pkp" ? "Tidak dikenakan (bukan PKP)" : rupiah(i.vat)],
            ["Total", rupiah(i.total)],
            ["Sisa tagihan", <span key="sisa" className="font-semibold">{rupiah(i.outstanding)}</span>],
            i.payable !== i.outstanding && ["Ditagih sekarang", <span key="kini" className="font-semibold">{rupiah(i.payable)}</span>],
          ]} />
        </div>
        {i.reminders.length > 0 && (
          <p className={MUTED}>{`Pengingat terkirim: ${i.reminders.map((m) => `${REMINDER[m.kind] ?? m.kind} (${when(m.sent_at)})`).join(", ")}`}</p>
        )}
        {i.attempts.length > 0 && (
          <ul className={PARTS} aria-label={`Pembayaran ${i.number}`}>
            {i.attempts.map((a) => (
              <li key={a.id} className={PART}>
                <p className={TEXT}>{`${a.reff_id} · ${a.channel} · ${rupiah(a.amount)} · ${ATTEMPT[a.state] ?? a.state}${a.rc ? ` · kode AutoLaris ${a.rc}` : ""}`}</p>
                {a.channel_cost !== null && a.channel_cost > 0 && <p className={MUTED}>{`Biaya penyedia ${rupiah(a.channel_cost)}, ditanggung KlinikMu.`}</p>}
                {a.observations.length > 0 && (
                  <ul className="m-0 grid min-w-0 list-none gap-1 p-0" aria-label="Jawaban AutoLaris">
                    {a.observations.map((o, k) => <li key={k} className={MUTED}>{`${when(o.at)} · ${ADVICE[o.interpreted] ?? o.interpreted}${o.rc ? ` · kode AutoLaris ${o.rc}` : ""}${o.status ? ` · status ${o.status}` : ""}${o.amount ? ` · nominal ${o.amount}` : ""}`}</li>)}
                  </ul>
                )}
                {a.notes.map((n, k) => <p key={k} className={MUTED}>{`Referensi dukungan ${n.evidence_ref} (${when(n.at)}): ${n.reason}`}</p>)}
                {finance && a.state === "unknown" && (
                  <Disclosure summary="Catat referensi dukungan" open={firstOpen === a.id}><div className="pt-2"><NoteForm attemptId={a.id} /></div></Disclosure>
                )}
              </li>
            ))}
          </ul>
        )}
        <MoneyParts i={i} finance={finance} po={po} today={today} />
      </li>
    );
  };
  const reviewCard = (v: BillingReview) => {
    const at = v.subject_id ? attempts.get(v.subject_id) : undefined;
    const isOpen = v.step % 2 === 0;
    return (
      <li key={v.id} className={ROW} data-review={isOpen ? "open" : "closed"}>
        <p className={ROW_NAME}>{REVIEW[v.kind] ?? v.kind}</p>
        {at && <a className={`${LINK} -my-2 justify-self-start text-sm`} href={`#tagihan-${at.i.id}`}>{`${at.i.number} · ${at.a.reff_id}`}</a>}
        <p className={MUTED}>{v.period ? `Periode ${period(v.period)}` : `Sejak ${when(v.created_at)}${at ? `. Pembayaran sekarang: ${(ATTEMPT[at.a.state] ?? at.a.state).toLowerCase()}` : ""}`}</p>
        {v.events.map((e, i) => (
          <p key={i} className={MUTED}>{`${e.action === "close" ? "Ditutup" : "Dibuka lagi"} ${e.by ? `oleh ${e.by}` : "otomatis"}, ${when(e.at)}: ${e.reason ?? "masalahnya muncul lagi"}`}</p>
        ))}
        {isOpen && v.stands && <p className={MUTED}>{STANDS[v.stands]}</p>}
        {finance && !(isOpen && v.stands) && (
          <Disclosure key={v.step} summary={isOpen ? "Tutup tinjauan ini" : "Buka lagi tinjauan ini"} open={firstOpen === v.id}>
            <div className="pt-2"><ReviewForm reviewId={v.id} step={v.step} about={at ? at.i.number : v.period ? period(v.period) : (REVIEW[v.kind] ?? v.kind)} /></div>
          </Disclosure>
        )}
      </li>
    );
  };
  const reviewed = new Set(toReview.map((v) => v.subject_id && attempts.get(v.subject_id)?.i.id));
  // A bill with nothing left to do folds away; a paid one with a transfer or a slip that still waits, or named under Perlu ditinjau, stays in sight.
  const waits = (i: ConsoleInvoice) => i.state === "issued" || reviewed.has(i.id) || i.transfers.some((t) => t.state === "recorded") || (i.withholding !== null && i.withholding.slip?.state !== "accepted") || (i.vat_status === "pkp" && !i.tax_invoice);
  const current = d.invoices.filter(waits);
  const settled = d.invoices.filter((i) => !waits(i));
  return (
    <ConsoleShell user={gate.user} current={HREF} leaf={name}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead href={HREF} title={name} badge={state && <StatusBadge tone={state.badgeTone}>{state.label}</StatusBadge>}
          actions={(finance || po) && <IssueButton tenantId={d.tenant.id} plan={d.plan.length === 0 ? undefined : d.plan.length === 1 ? `tagihan ${planned(d.plan[0])}` : `${d.plan.length} tagihan`} />} />
        <LinkTabs label="Data klinik" items={tenantViews(roles, d.tenant.id, HREF)} as="nav" />
        {done && <Notice tone="success">{done}</Notice>}

        {/* The facts are read first, on a phone too, and stand at the right of the work where there is room. */}
        <div className={RECORD.first}>
          <div className={RECORD.side}>
            <SectionCard id="ringkasan" title="Ringkasan">
              <Facts rows={[
                ["Sisa tagihan", <span key="sisa" className="text-lg/6 font-semibold tabular-nums">{rupiah(sum("outstanding"))}</span>],
                sum("payable") !== sum("outstanding") && ["Ditagih sekarang", rupiah(sum("payable"))],
                ["Tagihan terbuka", String(open.length)],
                dueFirst && ["Jatuh tempo", <span key="tempo" className="inline-flex flex-wrap items-center gap-2">{day(dueFirst)}{lateDays > 0 && <StatusBadge tone="danger">{`Lewat ${lateDays} hari`}</StatusBadge>}</span>],
                toReview.length > 0 && ["Perlu ditinjau", <a key="tinjau" className={LINK} href="#tinjauan">{`${toReview.length} tinjauan`}</a>],
                waitingRequests > 0 && ["Menunggu persetujuan", <a key="ajuan" className={LINK} href="#pengajuan">{`${waitingRequests} pengajuan`}</a>],
              ]} />
            </SectionCard>
            <SectionCard id="biaya" title="Biaya bulanan">
              <Facts rows={d.fee_versions.length === 0 ? [["Biaya standar", rupiah(DEFAULT_MONTHLY_FEE)]] : d.fee_versions.map((f) => [`Mulai ${period(f.effective_month)}`, rupiah(f.amount)] as const)} />
            </SectionCard>
            {d.credits.length > 0 && (
              <SectionCard id="kredit" title="Kredit dan pembebasan">
                <Facts rows={d.credits.map((c) => [CREDIT[c.kind] ?? c.kind, `${rupiah(c.amount)}, sisa ${rupiah(c.remaining)}`] as const)} />
              </SectionCard>
            )}
          </div>
          <div className={RECORD.main}>
            {d.reviews.length > 0 && (
              <SectionCard id="tinjauan" title={toReview.length > 0 ? "Perlu ditinjau" : "Tinjauan"}>
                {toReview.length > 0 && <ul className={ROWS}>{toReview.map(reviewCard)}</ul>}
                {reviewDone.length > 0 && <Disclosure summary={`${reviewDone.length} tinjauan ditutup`}><ul className={`${ROWS} pt-2`}>{reviewDone.map(reviewCard)}</ul></Disclosure>}
              </SectionCard>
            )}

            {/* V1: a person issues the first bill after reading it here; the daily job (vendor.billing_daily) issues the later months. */}
            <SectionCard id="tagihan" title="Tagihan" description={finance || po ? "Tagihan pertama diterbitkan Keuangan setelah memeriksa angkanya di sini. Bulan berikutnya terbit otomatis setiap tanggal 1." : undefined}>
              {d.plan.length > 0 && (
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border border-border bg-muted/35 p-4" data-plan>
                  <p className={ROW_NAME}>{d.invoices.length === 0 ? "Siap diterbitkan: tagihan pertama" : "Siap diterbitkan"}</p>
                  <Facts rows={d.plan.map((b) => [`${period(b.period)}, jatuh tempo ${day(b.due_date)}`,
                    `${rupiah(b.fee_amount)} sebulan${b.fee_default ? " (biaya standar)" : ""}${b.days === b.days_in_month ? "" : `, ${b.days} dari ${b.days_in_month} hari`} = ${rupiah(b.amount)}${b.vat === null ? "" : b.vat > 0 ? `, PPN ${rupiah(b.vat)}` : ", tanpa PPN"}`] as const)} />
                  {d.plan.some((b) => b.vat === null) && (
                    <p className={MUTED}>Belum bisa terbit: status PKP atau cara menghitung PPN belum disetujui. <Link prefetch={false} className={IN_TEXT} href={SETTINGS_HREF}>Buka Pajak & Rekening</Link></p>
                  )}
                  {d.plan.some((b) => b.fee_default) && finance && <p className={MUTED}>Memakai biaya standar. Bila klinik ini punya harga lain, ajukan perubahan biaya dulu.</p>}
                </div>
              )}
              {d.invoices.length === 0 && <CardNote>Belum ada tagihan.</CardNote>}
              {current.length > 0 && <ul className={ROWS}>{current.map(billCard)}</ul>}
              {settled.length > 0 && <Disclosure summary={`${settled.length} tagihan selesai`}><ul className={`${ROWS} pt-2`}>{settled.map(billCard)}</ul></Disclosure>}
            </SectionCard>

            <SectionCard id="pengajuan" title="Pengajuan perubahan biaya dan kredit">
              {d.requests.length === 0 ? <CardNote>Belum ada pengajuan.</CardNote> : (
                <ul className={ROWS}>
                  {d.requests.map((q) => {
                    const st = REQUEST_STATE[q.state] ?? REQUEST_STATE.pending;
                    const p = q.payload as { amount_rupiah?: number; effective_month?: string; invoice_id?: string };
                    const inv = d.invoices.find((i) => i.id === p.invoice_id);
                    const what = q.kind === "server_fee_change" ? `${rupiah(p.amount_rupiah ?? 0)} mulai ${period(p.effective_month ?? "2000-01")}`
                      : `${rupiah(p.amount_rupiah ?? 0)} untuk ${inv ? inv.number : "tagihan"}`;
                    const how = applied(q, d, now);
                    return (
                      <li key={q.id} className={ROW}>
                        <div className={ROW_HEAD}><p className={ROW_NAME}>{REQUEST[q.kind] ?? q.kind}</p><StatusBadge tone={st.badgeTone}>{st.label}</StatusBadge></div>
                        <div className="grid min-w-0 gap-1">
                          <p className={TEXT}>{what}</p>
                          <p className={TEXT}>{`Alasan: ${q.reason}`}</p>
                          <p className={MUTED}>{`Diajukan ${q.requested_by ? `oleh ${q.requested_by}, ` : ""}${when(q.requested_at)}.${q.decided_by ? ` Diputuskan oleh ${q.decided_by}.` : ""}`}</p>
                          {how && <p className={MUTED}>{how}</p>}
                        </div>
                        {q.state === "pending" && <RequestActions requestId={q.id} summary={`${(REQUEST[q.kind] ?? q.kind).toLowerCase()} ${what}`} blocked={notApplied(q, d, now)} canDecide={po && !q.mine} canCancel={finance && q.mine} />}
                      </li>
                    );
                  })}
                </ul>
              )}
              {finance && (
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] border-t border-border pt-2">
                  <Disclosure summary="Ajukan perubahan biaya"><div className="pt-2 pb-3"><FeeChangeForm tenantId={d.tenant.id} minMonth={nextMonth()} /></div></Disclosure>
                  {open.length > 0 && (
                    <Disclosure summary="Ajukan pembebasan atau kredit">
                      <div className="pt-2"><WaiverForm tenantId={d.tenant.id} invoices={open.map((i) => ({ id: i.id, label: `${i.number} · sisa ${rupiah(i.outstanding)}`, outstanding: i.outstanding }))} /></div>
                    </Disclosure>
                  )}
                </div>
              )}
            </SectionCard>
          </div>
        </div>
      </div>
    </ConsoleShell>
  );
}
