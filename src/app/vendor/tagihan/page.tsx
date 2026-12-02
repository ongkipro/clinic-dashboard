// Konsol Vendor › Tagihan Server (UX-43; Hybrid shadcn/ui Admin Console).
// The page rule is the menu rule (19 §3): vendor finance, platform owner and vendor auditor. Another vendor role gets the permission
// state inside the console, before the reader runs; RefusedScreen stays for gate-level refusals (network, inactive, 2FA).
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusBadge } from "../../../components/ui/status-badge";
import { billingList, type BillingGates } from "../../../modules/vendor/billing/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, mayOpen, PermissionState, RefusedScreen } from "../_lib/shell";
import s from "../_lib/console.module.css";
import { rupiah } from "./labels";

export const metadata: Metadata = { title: "Tagihan Server" };

const HREF = "/vendor/tagihan";
const TITLE = "Tagihan Server";
const count = new Intl.NumberFormat("id-ID");

// The owner decisions that hold billing (Q-13, Q-16, BILL-33). Codes stay out of the copy; each card says what is held. The console has
// no write path for these rows (vendor_billing_policy, autolaris_settlement_rules, vendor_profile tax evidence are set by the platform
// operator outside the console), so no card links to a form that does not exist.
function gateCards(g: BillingGates) {
  return [
    {
      key: "settlement",
      done: g.settlement_confirmed,
      title: g.settlement_confirmed ? "Pemetaan status lunas AutoLaris sudah dikonfirmasi" : "Pemetaan status lunas AutoLaris belum dikonfirmasi",
      held: "Tidak ada tagihan yang ditandai lunas otomatis. Jawaban rekonsiliasi AutoLaris yang tampak lunas masuk daftar tinjauan.",
    },
    {
      key: "fee-bearer",
      done: g.fee_bearer !== null,
      title: g.fee_bearer ? `Penanggung biaya kanal pembayaran: ${g.fee_bearer === "tenant" ? "klinik" : "vendor"}` : "Penanggung biaya kanal pembayaran belum diputuskan",
      held: "Klinik belum bisa membayar lewat QRIS/VA.",
    },
    {
      key: "tax-treatment",
      done: g.tax_treatment_set,
      title: g.tax_treatment_set ? "Perlakuan pajak tagihan sudah dikonfirmasi" : "Perlakuan pajak tagihan belum dikonfirmasi",
      held: "Tagihan baru tertahan sampai perlakuan pajak dikonfirmasi.",
    },
    {
      key: "vendor-tax",
      done: g.vendor_tax_status_set,
      title: g.vendor_tax_status_set ? "Status pajak vendor sudah dikonfirmasi" : "Bukti status pajak vendor belum lengkap",
      held: "Tagihan baru tertahan sampai status PKP / non-PKP vendor dan buktinya tercatat.",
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
  const cards = gateCards(gates);
  const waiting = cards.filter((c) => !c.done).length;
  // Only the platform owner decides; the other roles read who decides.
  const decider = gate.user.roles.includes("platform_owner") ? "Anda (Pemilik Platform)" : "Pemilik Platform";

  return shell(
    <div className={s.page}>
      <div className={s.head}>
        <h1 className={s.title}>{TITLE}</h1>
        <p className={s.lead}>Biaya server bulanan per klinik, tagihan, pembayaran AutoLaris dan pengajuan perubahan atau pembebasan.</p>
      </div>
      {waiting > 0 && (
        <p className={s.warnNotice} role="status">
          Penagihan tertahan: {waiting} keputusan belum diambil. Diputuskan oleh {decider}.
        </p>
      )}
      {tenants.length > 0 && (
        <ul className={s.kpiGrid} aria-label="Ringkasan tagihan server">
          <li className={s.kpiCard}>
            <p className={s.kpiLabel}>Klinik Ditagih</p>
            <p className={s.kpiValue}>{count.format(tenants.length)}</p>
            <p className={s.kpiSub}>klinik dengan tagihan server</p>
          </li>
          <li className={s.kpiCard}>
            <p className={s.kpiLabel}>Tagihan Terbuka</p>
            <p className={s.kpiValue}>{count.format(totalOpen)}</p>
            <p className={s.kpiSub}>belum lunas</p>
          </li>
          <li className={s.kpiCard}>
            <p className={s.kpiLabel}>Total Sisa Tagihan</p>
            <p className={s.kpiValue}>{rupiah(totalOutstanding)}</p>
            <p className={s.kpiSub}>dari {count.format(totalOpen)} tagihan terbuka</p>
          </li>
          <li className={s.kpiCard}>
            <p className={s.kpiLabel}>Perlu Tinjauan</p>
            <p className={s.kpiValue}>{count.format(totalReviews)}</p>
            <p className={s.kpiSub}>{count.format(totalRequests)} pengajuan menunggu</p>
          </li>
        </ul>
      )}
      <section className={s.section} aria-labelledby="keputusan">
        <h2 id="keputusan" className={s.sectionTitle}>Menunggu Keputusan Pemilik</h2>
        <ul className={`${s.cards} ${s.cardsAlways}`}>
          {cards.map((c) => (
            <li key={c.key} className={s.card}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className={s.cardTitle}>{c.title}</p>
                <StatusBadge tone={c.done ? "success" : "warning"}>{c.done ? "Siap" : "Menunggu"}</StatusBadge>
              </div>
              {!c.done && <p className={s.boxMuted}>{c.held}</p>}
              {!c.done && <p className={s.help}>Diputuskan oleh {decider}.</p>}
            </li>
          ))}
        </ul>
      </section>
      {tenants.length === 0 ? (
        <div className={s.box} role="status"><p className={s.boxMuted}>Belum ada klinik yang ditagih.</p></div>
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
                <Link prefetch={false} className={s.cardLink} href={`/vendor/tagihan/${t.id}`}>{t.name ?? "Belum ada nama badan usaha"}</Link>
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
    </div>,
  );
}
