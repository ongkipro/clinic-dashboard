// Konsol Pengelola › Klinik (UX-40).
// Lifecycle state, legal name, branch count, reasons of trouble, preparation and use; fee and payment for the money roles (0402):
// platform pages never show patient, staff or clinical data (PR-60). Tenant names are React text only (SEC-21).
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { buttonVariants } from "../../../components/ui/button";
import { call, consoleGate } from "../_lib/server";
import { ConsoleShell, mayOpen, PageHead, RefusedScreen } from "../_lib/shell";
import { parseSearch, parseStatus, type TenantRow, TenantList } from "./tenant-list";

export const metadata: Metadata = { title: "Klinik" };

export default async function TenantPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const r = await call<{ rows: TenantRow[] }>("vendor_console_tenants", gate.caller);
  if (!r.ok) throw new Error("vendor_console_tenants refused");
  const q = await searchParams;
  const canAdd = gate.user.roles.some((x) => x === "onboarding" || x === "platform_owner");
  return (
    <ConsoleShell user={gate.user} current="/vendor/tenant">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead
          href="/vendor/tenant"
          lead="Semua klinik: kondisinya hari ini, apa yang ditunggu, dan siapa yang melanjutkan."
          actions={canAdd && <Link prefetch={false} className={`${buttonVariants()} no-underline`} href="/vendor/tenant/baru">Tambah Klinik</Link>}
        />
        <TenantList rows={r.data.rows} status={parseStatus(q.status)} search={parseSearch(q.cari)} healthLink={mayOpen(gate.user.roles, "/vendor/kesehatan")} canAdd={canAdd} />
      </div>
    </ConsoleShell>
  );
}
