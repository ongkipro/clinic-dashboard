// Konsol Vendor › Tagihan Server (UX-43; Hybrid shadcn/ui Admin Console).
// The page rule is the menu rule (19 §3): vendor finance, platform owner and vendor auditor. Another vendor role gets the permission
// state inside the console, before the reader runs; RefusedScreen stays for gate-level refusals (network, inactive, 2FA).
import type { Metadata } from "next";
import { Building2, ClipboardList, Receipt, Wallet } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusBadge } from "../../../components/ui/status-badge";
import { billingList, type BillingGates } from "../../../modules/vendor/billing/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { Attention, ConsoleShell, ListEmpty, mayOpen, PermissionState, RefusedScreen } from "../_lib/shell";
import s from "../_lib/console.module.css";
import { rupiah } from "./labels";

export const metadata: Metadata = { title: "Tagihan Server" };

const HREF = "/vendor/tagihan";
const TITLE = "Tagihan Server";
const count = new Intl.NumberFormat("id-ID");

// The owner decisions that hold billing (Q-13, Q-16, BILL-33). Codes stay out of the copy; each row says what is held. The console has
// no write path for these rows (vendor_billing_policy, autolaris_settlement_rules, vendor_profile tax evidence are set by the platform
// operator outside the console), so the list says so once and links to no form.
function decisions(g: BillingGates) {
  return [
    {
      key: "settlement",
      done: g.settlement_confirmed,
      title: "Aturan kapan pembayaran AutoLaris dianggap lunas",
      held: "Pembayaran yang tampak lunas harus ditinjau dulu, tidak otomatis lunas.",
    },
    {
      key: "fee-bearer",
      done: g.fee_bearer !== null,
      title: "Siapa yang menanggung biaya QRIS/VA",
      answer: g.fee_bearer === "tenant" ? "Klinik" : "Vendor",
      held: "Klinik belum bisa membayar lewat QRIS/VA.",
      // The database takes payments only with "tenant" (0120 fee_policy_unsupported), so this answer still holds them.
      still: g.fee_bearer === "vendor" ? "Klinik belum bisa membayar lewat QRIS/VA: sistem baru mendukung biaya yang ditanggung klinik." : undefined,
    },
    {
      key: "tax-treatment",
      done: g.tax_treatment_set,
      title: "Perlakuan pajak tagihan",
      held: "Tagihan baru belum bisa terbit.",
    },
    {
      key: "vendor-tax",
      done: g.vendor_tax_status_set,
      title: "Status pajak vendor (PKP atau bukan) dan buktinya",
      held: "Tagihan baru belum bisa terbit.",
    },
  ];
}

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
  // Only the platform owner decides; the other roles read who decides.
  const decider = gate.user.roles.includes("platform_owner") ? "Anda (Pemilik Platform)" : "Pemilik Platform";

  return shell(
    <div className={s.page}>
      <div className={s.head}>
        <h1 className={s.title}>{TITLE}</h1>
        <p className={s.lead}>Biaya server bulanan tiap klinik, tagihan, dan pengajuan perubahannya.</p>
      </div>
      {waiting > 0 && (
        <Attention href="#keputusan" goes="Lihat keputusan">Penagihan tertahan: {waiting} keputusan belum diambil.</Attention>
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
        <h2 id="keputusan" className={`${s.sectionTitle} scroll-mt-20`}>Keputusan Penagihan</h2>
        {waiting > 0 && (
          <p className={s.boxMuted}>
            Diputuskan oleh {decider}. Belum ada formulirnya di konsol ini: kirim keputusan dan buktinya ke pengelola server untuk dicatat.
          </p>
        )}
        <ul className={`${s.facts} list-none`}>
          {rows.map((d) => (
            <li key={d.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border py-3 last:border-b-0" data-decision={d.key} data-done={d.done}>
              <div className="min-w-0 flex-[1_1_16rem]">
                <p className={s.cardTitle}>{d.title}</p>
                {(!d.done || d.still) && <p className={s.boxMuted}>{d.still ?? d.held}</p>}
              </div>
              <StatusBadge tone={d.done ? "success" : "warning"}>{d.done ? d.answer ?? "Sudah diputuskan" : "Belum diputuskan"}</StatusBadge>
            </li>
          ))}
        </ul>
      </section>
    </div>,
  );
}
