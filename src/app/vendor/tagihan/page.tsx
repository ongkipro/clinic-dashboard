// Konsol Vendor › Tagihan Server (UX-43; Hybrid shadcn/ui Admin Console).
// The page rule is the menu rule (19 §3): vendor finance, platform owner and vendor auditor. Another vendor role gets the permission
// state inside the console, before the reader runs; RefusedScreen stays for gate-level refusals (network, inactive, 2FA).
import type { Metadata } from "next";
import { Building2, ClipboardList, Receipt, Wallet } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusBadge } from "../../../components/ui/status-badge";
import { billingList, type BillingGates, type DecisionKind } from "../../../modules/vendor/billing/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { Attention, ConsoleShell, ListEmpty, mayOpen, PermissionState, RefusedScreen } from "../_lib/shell";
import s from "../_lib/console.module.css";
import { day, rupiah } from "./labels";
import { KIND, nearPkpLimit, SETTINGS_HREF } from "./pengaturan/labels";

export const metadata: Metadata = { title: "Tagihan Server" };

const HREF = "/vendor/tagihan";
const TITLE = "Tagihan Server";
const count = new Intl.NumberFormat("id-ID");

// The values that hold billing while they are empty (Q-13, Q-16, BILL-33; 0331): asked and approved on Pajak & Rekening.
const decisions = (g: BillingGates): { kind: DecisionKind; done: boolean }[] => [
  { kind: "tax_status", done: g.vendor_tax_status_set },
  { kind: "tax_treatment", done: g.tax_treatment_set },
  { kind: "bank_account", done: g.bank_account_set },
  { kind: "income_tax", done: g.income_tax_set },
  { kind: "settlement_rule", done: g.settlement_confirmed },
  { kind: "fee_bearer", done: g.fee_bearer !== null },
];

export default async function TagihanPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} />);
  const r = await billingList(await vendorPool(), gate.caller);
  if (!r.ok && r.reason === "role_not_held") return shell(<PermissionState title={TITLE} href={HREF} />);
  if (!r.ok) return <RefusedScreen reason={r.reason ?? "forbidden"} />;
  const { tenants, gates } = r.data;
  const totalOpen = tenants.reduce((acc, t) => acc + t.issued, 0);
  const totalOutstanding = tenants.reduce((acc, t) => acc + t.outstanding, 0);
  const totalReviews = tenants.reduce((acc, t) => acc + t.reviews, 0);
  const totalRequests = tenants.reduce((acc, t) => acc + t.pending_requests, 0);
  const rows = decisions(gates);
  const waiting = rows.filter((c) => !c.done).length;
  const first = tenants.filter((t) => t.first_bill !== null);
  const transfers = tenants.filter((t) => t.transfers_waiting > 0);
  const slips = tenants.filter((t) => t.slips_waiting > 0);
  const work = (t: (typeof tenants)[number]) => [t.transfers_waiting > 0 && `${t.transfers_waiting} transfer menunggu konfirmasi`, t.slips_waiting > 0 && `${t.slips_waiting} bukti potong perlu diperiksa`]
    .filter(Boolean).join(", ");

  return shell(
    <div className={s.page}>
      <div className={s.header}>
        <div className={s.head}>
          <h1 className={s.title}>{TITLE}</h1>
          <p className={s.lead}>Biaya server bulanan tiap klinik, tagihan, dan pengajuan perubahannya.</p>
        </div>
        <Link prefetch={false} className={s.plain} href={SETTINGS_HREF}>Pajak & Rekening</Link>
      </div>
      {waiting > 0 && (
        <Attention href={SETTINGS_HREF} goes="Buka Pajak & Rekening">{`${waiting} nilai penagihan belum lengkap.`}</Attention>
      )}
      {gates.pending_decisions > 0 && <Attention href={`${SETTINGS_HREF}#menunggu`} goes="Lihat pengajuan">{`${gates.pending_decisions} pengajuan nilai penagihan menunggu persetujuan.`}</Attention>}
      {nearPkpLimit(r.data.billed_this_year, r.data.is_pkp) && (
        <Attention href={SETTINGS_HREF} goes="Buka Pajak & Rekening">{`Tagihan tahun ini ${rupiah(r.data.billed_this_year)}, mendekati batas wajib PKP Rp4,8 miliar.`}</Attention>
      )}
      {tenants.length > 0 && (
        <ul className={s.kpiGrid} aria-label="Ringkasan tagihan server">
          <li className={s.kpiCard}>
            <p className={s.kpiLabel}>Klinik Ditagih <Building2 aria-hidden="true" /></p>
            <p className={s.kpiSub}>kena biaya bulanan</p>
            <p className={s.kpiValue}>{count.format(tenants.length)}</p>
          </li>
          <li className={s.kpiCard}>
            <p className={s.kpiLabel}>Tagihan Terbuka <Receipt aria-hidden="true" /></p>
            <p className={s.kpiSub}>belum lunas</p>
            <p className={s.kpiValue}>{count.format(totalOpen)}</p>
          </li>
          <li className={s.kpiCard}>
            <p className={s.kpiLabel}>Total Sisa Tagihan <Wallet aria-hidden="true" /></p>
            <p className={s.kpiSub}>dari {count.format(totalOpen)} tagihan terbuka</p>
            <p className={s.kpiValue}>{rupiah(totalOutstanding)}</p>
          </li>
          <li className={s.kpiCard}>
            <p className={s.kpiLabel}>Perlu Tinjauan <ClipboardList aria-hidden="true" /></p>
            <p className={s.kpiSub}>{count.format(totalRequests)} pengajuan menunggu</p>
            <p className={s.kpiValue}>{count.format(totalReviews)}</p>
          </li>
        </ul>
      )}
      {first.length > 0 && (
        <section className={s.section} aria-labelledby="pertama">
          <h2 id="pertama" className={s.sectionTitle}>Menunggu Tagihan Pertama</h2>
          <ul className={`${s.facts} list-none`}>
            {first.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2" data-first-bill>
                <div className="min-w-0 flex-[1_1_16rem]">
                  <Link prefetch={false} className={s.rowLink} href={`/vendor/tagihan/${t.id}`}>{t.name ?? "Belum ada nama badan usaha"}</Link>
                  <p className={s.boxMuted}>{`Beroperasi sejak ${day(t.first_bill!.since)}. Biaya ${rupiah(t.first_bill!.fee)} sebulan${t.first_bill!.fee_default ? ", biaya standar" : ""}. ${t.first_bill!.bills} tagihan siap terbit.`}</p>
                </div>
                {t.first_bill!.held ? <StatusBadge tone="warning">Tertahan: pajak belum lengkap</StatusBadge> : <Link prefetch={false} className={s.plain} href={`/vendor/tagihan/${t.id}`}>Periksa dan Terbitkan</Link>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {(transfers.length > 0 || slips.length > 0) && (
        <section className={s.section} aria-labelledby="diperiksa">
          <h2 id="diperiksa" className={s.sectionTitle}>Perlu Diperiksa</h2>
          <ul className={`${s.facts} list-none`}>
            {tenants.filter((t) => t.transfers_waiting > 0 || t.slips_waiting > 0).map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <Link prefetch={false} className={s.rowLink} href={`/vendor/tagihan/${t.id}`}>{t.name ?? "Belum ada nama badan usaha"}</Link>
                <span className={s.boxMuted}>{work(t)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {tenants.length === 0 ? (
        <ListEmpty title="Belum ada klinik yang ditagih.">Klinik muncul di sini setelah statusnya Aktif.</ListEmpty>
      ) : (
        <section className={s.section} aria-labelledby="klinik">
          <h2 id="klinik" className={s.sectionTitle}>Klinik</h2>
          <div className={s.tableWrap} role="region" aria-label="Tagihan per klinik" tabIndex={0}>
            <table className={s.table}>
              <caption className="sr-only">Tagihan per klinik</caption>
              <thead>
                <tr>
                  <th scope="col">Klinik</th>
                  <th scope="col" className={s.num}>Tagihan terbuka</th>
                  <th scope="col" className={s.num}>Sisa tagihan</th>
                  <th scope="col" className={s.num}>Tinjauan</th>
                  <th scope="col" className={s.num}>Pengajuan</th>
                </tr>
              </thead>
              <tbody>
                {tenants.map((t) => (
                  <tr key={t.id}>
                    <th scope="row"><Link prefetch={false} className={s.rowLink} href={`/vendor/tagihan/${t.id}`}>{t.name ?? "Belum ada nama badan usaha"}</Link></th>
                    <td className={s.num}>{count.format(t.issued)}</td>
                    <td className={s.num}>{rupiah(t.outstanding)}</td>
                    <td className={s.num}>{count.format(t.reviews)}</td>
                    <td className={s.num}>{count.format(t.pending_requests)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={s.cards} aria-label="Tagihan per klinik">
            {tenants.map((t) => (
              <li key={t.id} className={s.card}>
                <Link prefetch={false} className={s.rowLink} href={`/vendor/tagihan/${t.id}`}>{t.name ?? "Belum ada nama badan usaha"}</Link>
                <dl className={s.pairs}>
                  <div><dt>Tagihan terbuka</dt><dd>{count.format(t.issued)}</dd></div>
                  <div><dt>Sisa tagihan</dt><dd>{rupiah(t.outstanding)}</dd></div>
                  <div><dt>Tinjauan</dt><dd>{count.format(t.reviews)}</dd></div>
                  <div><dt>Pengajuan</dt><dd>{count.format(t.pending_requests)}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className={s.section} aria-labelledby="keputusan">
        <h2 id="keputusan" className={`${s.sectionTitle} scroll-mt-20`}>Nilai Penagihan</h2>
        <ul className={`${s.facts} list-none`}>
          {rows.map((d) => (
            <li key={d.kind} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2" data-decision={d.kind} data-done={d.done}>
              <div className="min-w-0 flex-[1_1_16rem]">
                <p className={s.cardTitle}>{KIND[d.kind].title}</p>
                {!d.done && <p className={s.boxMuted}>{KIND[d.kind].held}</p>}
              </div>
              <StatusBadge tone={d.done ? "success" : "warning"}>{d.done ? "Sudah berlaku" : "Belum diisi"}</StatusBadge>
            </li>
          ))}
        </ul>
        <p className={s.boxMuted}>Diajukan Keuangan Vendor atau Pemilik Platform, lalu disetujui Pemilik Platform lain di <Link prefetch={false} className={s.inlineLink} href={SETTINGS_HREF}>Pajak & Rekening</Link>.</p>
      </section>
    </div>,
  );
}
