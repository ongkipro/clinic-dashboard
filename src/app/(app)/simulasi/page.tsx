// Simulasi Pembayaran (UX-56, 19:119; T-073): only where the payment port is the mock and the deployment is not
// production (BILL-29). A SIMULASI banner; the tenant's simulated charges (pending first) with Lunas · Kedaluwarsa ·
// Gagal · Kirim Ulang Webhook; Aktifkan Port Simulasi for owner and manager before the port exists. Amounts never
// enter K1.
import type { Metadata } from "next";
import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { PageTitle } from "../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { simulasiList, type SimulasiList } from "../../../modules/payments/payments";
import { deployEnv } from "../../../modules/vendor/profile/profile";
import { rp, when } from "../kasir/labels";
import { EnableForm, SimActions } from "./forms";

export const metadata: Metadata = { title: "Simulasi Pembayaran" };
const TITLE = "Simulasi Pembayaran";
const READERS: readonly Role[] = ["owner", "manager", "fo_cashier", "finance"];
const CH = { qris: "QRIS", va: "VA", payment_link: "Link Bayar" } as const;
const STATE: Record<string, { label: string; tone: "success" | "warning" | "locked" | "danger" }> = {
  pending: { label: "Menunggu", tone: "warning" }, paid: { label: "Lunas", tone: "success" }, expired: { label: "Kedaluwarsa", tone: "locked" },
  failed: { label: "Gagal", tone: "danger" }, cancelled: { label: "Dibatalkan", tone: "locked" },
};
const card = "grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

async function Body() {
  if (deployEnv() === "production") notFound();
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.includes(c.actingRole as Role)) return <PermissionState title={TITLE} object="simulasi pembayaran" roles={READERS} role={c?.actingRole} />;
  let d: SimulasiList;
  try {
    d = await withTenantContext(await appPool(), c, (db) => simulasiList(db));
  } catch (e) {
    if (e instanceof CommandError) return <PermissionState title={TITLE} object="simulasi pembayaran" roles={READERS} role={c.actingRole} />;
    throw e;
  }
  const ctx = renderedContext(c);
  const empty = "m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm text-muted-foreground shadow-xs";
  return (
    <section className="grid min-w-0 gap-4">
      <PageTitle title={TITLE} subtitle="Untuk mencoba pembayaran QRIS, VA, dan Link sebelum dipakai pasien." />
      {/* UX-56 banner SIMULASI: under the title, with an icon and words. */}
      <p role="note" className="m-0 flex items-start gap-2 rounded-[var(--radius-field)] border border-warning/30 bg-[var(--warning-soft)] px-4 py-3 text-sm text-[var(--warning)]">
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span><strong>SIMULASI.</strong> Pembayaran di sini tiruan: tanpa uang sungguhan dan tidak masuk laporan pendapatan.</span>
      </p>
      {!d.port ? (
        <div role="status" className="grid gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
          <p className="m-0 text-sm text-muted-foreground">{d.can_enable ? "Simulasi pembayaran belum diaktifkan." : "Simulasi pembayaran belum diaktifkan. Minta Owner atau Manajer mengaktifkannya di halaman ini."}</p>
          {d.can_enable && <p className="m-0 max-w-[65ch] text-sm">Setelah diaktifkan, tagihan QRIS, VA, dan Link dari Kasir di semua cabang muncul di halaman ini. Anda menekan Lunas, Kedaluwarsa, atau Gagal untuk melihat hasilnya.</p>}
          {d.can_enable && <EnableForm ctx={ctx} />}
        </div>
      ) : d.charges.length === 0 ? (
        <p role="status" className={empty}>Belum ada tagihan QRIS, VA, atau Link. Buat dari halaman tagihan di Kasir.</p>
      ) : (
        <ul aria-label="Tagihan simulasi" className="m-0 grid min-w-0 list-none items-start gap-4 p-0 @t3/page:grid-cols-2 @t5/page:grid-cols-3">
          {d.charges.map((x) => {
            const st = STATE[x.state] ?? STATE.pending;
            return (
              <li key={x.id} className={card}>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-semibold tabular-nums">{`${CH[x.channel]} ${rp(x.amount)}`}</span>
                  <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                  {x.review_flag && <StatusBadge tone="danger">Perlu ditinjau</StatusBadge>}
                </div>
                <p className={`${muted} tabular-nums`}>{`dibuat ${when(x.created_at)} · status di gateway tiruan: ${STATE[x.mock_state ?? ""]?.label ?? "belum ada"}${x.balance_pending ? ` · ${rp(x.balance_pending)} menunggu saldo` : ""}`}</p>
                <Link href={`/kasir/${x.invoice_id}`} className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">
                  {`Buka ${x.invoice_number ?? "tagihan"}`}
                </Link>
                <SimActions ctx={ctx} charge={x.id} label={`${CH[x.channel]} ${rp(x.amount)}`} open={x.mock_state === "pending"} sent={!!x.mock_event} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function SimulasiPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={3} />}><Body /></Suspense>
    </main>
  );
}
