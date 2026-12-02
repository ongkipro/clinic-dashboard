// Pembayaran (online) (19 §2.7, UX-12 ▸ Pengaturan Bayar, PR-68, T-073; HYG-NAV-2): the owner's view of online payment — provider,
// environment, active channels, reference prefix. Only the simulated gateway exists on main: where it is active every QRIS / VA / Link
// payment is marked SIMULASI and never enters revenue reports (BILL-29); a real provider is not available yet (said, never offered as a
// button). The simulated port is switched on in Simulasi Pembayaran (owner, manager; never in production). Fees per method arrive with a
// real provider. No secret or key version is shown.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { when } from "../labels";
import { loadPorts } from "./data";
import { CHANNEL_LABEL, ENV_LABEL, portStatus, PROVIDER_LABEL } from "./model";

export const metadata: Metadata = { title: "Pembayaran — Kasir — Clinic Dashboard" };
const muted = "m-0 text-sm text-muted-foreground";
const Main = ({ children }: { children: React.ReactNode }) => <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</main>;
const SUBTITLE = "Pembayaran online: QRIS, Virtual Account dan Link Bayar";

async function Body() {
  const p = await loadPorts();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <Main><PageTitle title="Pembayaran" subtitle={SUBTITLE} /><PermissionState object="pengaturan pembayaran" /></Main>;
  const st = portStatus(p.ports, p.env);
  return (
    <Main>
      <PageTitle title="Pembayaran" subtitle={SUBTITLE} />
      {st.kind === "none" ? (
        // One empty state: what is missing, what still works, and the one thing the owner can do here.
        <div role="status" className="grid max-w-3xl gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
          <p className="m-0 font-semibold">Belum ada pembayaran online yang aktif.</p>
          <p className={muted}>QRIS, Virtual Account dan Link Bayar belum bisa dipakai. Pembayaran tunai, EDC dan transfer tetap jalan di Kasir.</p>
          {st.canEnableMock
            ? <Link href="/simulasi" className="inline-flex min-h-[var(--target)] items-center self-start font-semibold text-[var(--tint)]">Coba alur pembayaran di Simulasi Pembayaran</Link>
            : <p className={muted}>Simulasi tidak tersedia di lingkungan produksi.</p>}
        </div>
      ) : (
        <p className={muted}>Penyedia pembayaran sungguhan belum bisa dipilih. Pembayaran tunai, EDC dan transfer tetap jalan di Kasir.</p>
      )}
      {p.ports.length > 0 && (
        <ul aria-label="Pembayaran online" className="m-0 grid min-w-0 max-w-3xl list-none gap-3 p-0">
          {p.ports.map((x) => (
            <li key={x.id} className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h2 className="m-0 text-base font-semibold text-foreground">{PROVIDER_LABEL[x.provider] ?? x.provider}</h2>
                <StatusBadge tone={x.active ? "success" : "locked"}>{x.active ? "Aktif" : "Nonaktif"}</StatusBadge>
                {x.provider === "mock" && <StatusBadge tone="warning">SIMULASI</StatusBadge>}
              </div>
              <dl className="m-0 grid grid-cols-[9rem_minmax(0,1fr)] gap-x-3 gap-y-1">
                <dt className={muted}>Lingkungan</dt><dd className="m-0">{ENV_LABEL[x.environment] ?? x.environment}</dd>
                <dt className={muted}>Kanal aktif</dt><dd className="m-0">{x.channels.map((ch) => CHANNEL_LABEL[ch] ?? ch).join(", ")}</dd>
                <dt className={muted}>Prefiks referensi</dt><dd className="m-0 tabular">{x.orderPrefix}</dd>
                <dt className={muted}>Dibuat</dt><dd className="m-0">{when(x.createdAt)}</dd>
                <dt className={muted}>Biaya per metode</dt><dd className="m-0">Diatur bersama penyedia sungguhan (simulasi tanpa biaya)</dd>
              </dl>
              {x.provider === "mock" && <p className={muted}>Pembayaran lewat simulasi ditandai SIMULASI dan tidak masuk laporan uang masuk.</p>}
            </li>
          ))}
        </ul>
      )}
    </Main>
  );
}

export default function PengaturanBayarPage() {
  return <Suspense fallback={<Main><LoadingList rows={2} label="Memuat pengaturan pembayaran" /></Main>}><Body /></Suspense>;
}
