// Konsol Vendor › Tenant (UX-40, Hybrid shadcn/ui Admin Console).
// Lifecycle state, legal name, branch count, monthly fee, go-live date, payment status and a health tone (19 §3; HYG-AUDIT-11):
// platform pages never show patient, staff or clinical data (PR-60). Tenant names are React text only (SEC-21).
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { call, consoleGate } from "../_lib/server";
import { ConsoleShell, mayOpen, RefusedScreen } from "../_lib/shell";
import { parseStatus, type TenantRow, TenantList } from "./tenant-list";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Klinik" };

export default async function TenantPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const r = await call<{ rows: TenantRow[] }>("vendor_console_tenants", gate.caller);
  if (!r.ok) throw new Error("vendor_console_tenants refused");
  const rows = r.data.rows;
  const status = parseStatus((await searchParams).status);
  return (
    <ConsoleShell user={gate.user} current="/vendor/tenant">
      <div className={s.page}>
        <div className={s.header}>
          <div className={s.head}>
            <h1 className={s.title}>Klinik</h1>
            <p className={s.lead}>Klinik yang terdaftar: status, biaya bulanan, cabang, tanggal mulai beroperasi, status bayar, dan kesehatan.</p>
          </div>
          {gate.user.roles.some((r) => r === "onboarding" || r === "platform_owner") && (
            <Link prefetch={false} className={s.primary} href="/vendor/tenant/baru">
              Tambah Klinik
            </Link>
          )}
        </div>
        <TenantList rows={rows} status={status} healthLink={mayOpen(gate.user.roles, "/vendor/kesehatan")} />
      </div>
    </ConsoleShell>
  );
}
