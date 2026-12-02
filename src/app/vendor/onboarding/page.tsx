// Konsol Vendor › Onboarding (UX-41, PR-59): the tenants in onboarding, each opening its checklist.
// Platform page: lifecycle state, legal name and branch count only (vendor_console_tenants); never
// patient, staff or clinical data (PR-60). Tenant names are React text (SEC-21).
// The page rule is the menu rule (19 §3, PR-87): onboarding and platform owner only; another vendor role gets the permission state
// before any reader runs.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { call, consoleGate } from "../_lib/server";
import { ConsoleShell, mayOpen, PermissionState, RefusedScreen } from "../_lib/shell";
import type { TenantRow } from "../tenant/tenant-list";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Onboarding" };

const HREF = "/vendor/onboarding";
const TITLE = "Onboarding";
const count = new Intl.NumberFormat("id-ID");

export default async function OnboardingPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} />);
  const r = await call<{ rows: TenantRow[] }>("vendor_console_tenants", gate.caller);
  if (!r.ok) throw new Error("vendor_console_tenants refused");
  const rows = r.data.rows.filter((t) => t.state === "onboarding");
  return shell(
    <div className={s.page}>
      <div className={s.head}>
        <h1 className={s.title}>{TITLE}</h1>
        <p className={s.lead}>Klinik yang sedang disiapkan untuk beroperasi, dengan ceklis per klinik dan per cabang.</p>
      </div>
      {rows.length === 0 ? (
        <div className={s.box} role="status">
          <p className={s.boxText}>Tidak ada klinik dalam onboarding.</p>
          <p className={s.boxMuted}>Klinik masuk ke sini setelah Mulai Onboarding di halaman Tenant. Ceklis klinik yang sudah aktif tetap dapat dibuka dari detail tenantnya.</p>
          <Link prefetch={false} className={s.plain} href="/vendor/tenant">
            Buka Tenant
          </Link>
        </div>
      ) : (
        <>
          <p className={s.lead}>{count.format(rows.length)} klinik dalam onboarding</p>
          <ul className={`${s.cards} ${s.cardsAlways}`} aria-label="Klinik dalam onboarding">
            {rows.map((t) => (
              <li key={t.id} className={s.card}>
                <Link prefetch={false} className={s.cardLink} href={`/vendor/onboarding/${t.id}`}>
                  {t.name ?? "Belum ada nama badan usaha"}
                </Link>
                <dl className={s.pairs}>
                  <div>
                    <dt>Cabang</dt>
                    <dd>{count.format(t.branches)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>,
  );
}
