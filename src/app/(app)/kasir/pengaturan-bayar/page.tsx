// Pembayaran (online) (19 §2.7, UX-12 ▸ Pengaturan Bayar, PR-68, T-073; HYG-NAV-2): the owner's view of online payment — provider,
// environment, active channels, reference prefix. Only the simulated gateway exists on main: where it is active every QRIS / VA / Link
// payment is marked SIMULASI and never enters revenue reports (BILL-29); a real provider is not available yet (said, never offered as a
// button). The simulated port is switched on in Simulasi Pembayaran (owner, manager; never in production). Fees per method arrive with a
// real provider. No secret or key version is shown. Under it the owner types in the data of the provider the clinic chose (0655): kept, not switched on.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormSection } from "../../../../components/templates/form-page";
import { PageTitle } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { StateTile } from "../../../../components/ui/state-tile";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { PengaturanFrame } from "../../pengaturan/frame";
import { Main, pair } from "../frame";
import { when } from "../labels";
import { missing } from "../../../../modules/payments/provider-labels";
import { loadPorts } from "./data";
import { ProviderForm } from "./forms";
import { CHANNEL_LABEL, ENV_LABEL, portStatus, PROVIDER_LABEL } from "./model";

export const metadata: Metadata = { title: "Pembayaran Online · Kasir" };
const note = "m-0 max-w-[70ch] text-sm text-muted-foreground";
// A real provider is connected by the application team (its own task, never from this page); only the simulation is switched on here.
const WHO = "Isi data penyedia di bawah begitu ada. KlinikMu yang menghubungkannya, jadi menyimpan data belum menyalakan pembayaran online.";
const STILL = "Pembayaran tunai, EDC, dan transfer tetap jalan di Kasir.";
const Facts = ({ rows }: { rows: [string, string][] }) => (
  <dl className="m-0 grid min-w-0 divide-y divide-border text-sm">
    {rows.map(([k, v]) => <div key={k} className={`${pair} py-2.5 first:pt-0 last:pb-0`}><dt className="text-muted-foreground">{k}</dt><dd className="m-0 min-w-0 font-medium [overflow-wrap:anywhere]">{v}</dd></div>)}
  </dl>
);
const TITLE = "Pembayaran Online";
const SUBTITLE = "QRIS, Virtual Account, dan Link Bayar.";

async function Body() {
  const p = await loadPorts();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <Main><PermissionState title={TITLE} object="pengaturan pembayaran" page="/kasir/pengaturan-bayar" /></Main>;
  const st = portStatus(p.ports, p.env);
  return (
    <Main>
      <PageTitle title={TITLE} back={{ label: "Pengaturan", href: "/pengaturan" }} subtitle={SUBTITLE} />
      <PengaturanFrame role="owner" active="pembayaran">{/* PORT_VIEWERS: only the owner gets here */}
      {st.kind === "none" ? (
        // One empty state: what is missing, what still works, and the one thing the owner can do here.
        <div role="status" className="grid min-w-0 justify-items-center gap-3 rounded-[var(--radius-group)] border border-border bg-card px-4 py-10 text-center">
          <StateTile of="empty" />
          <h2 className="m-0 text-base font-semibold">Belum ada pembayaran online yang aktif.</h2>
          <p className={note}>QRIS, Virtual Account, dan Link Bayar belum bisa dipakai. {STILL}</p>
          <p className={note}>{WHO}</p>
          {st.canEnableMock
            ? <Link href="/simulasi" className={`${buttonVariants({ variant: "outline" })} mt-1 no-underline`}>Coba di Simulasi Pembayaran</Link>
            : <p className={note}>Simulasi tidak tersedia di aplikasi ini.</p>}
        </div>
      ) : (
        <p className={note}>{`${WHO} ${STILL}`}</p>
      )}
      {p.ports.map((x) => (
        <FormSection key={x.id} title={PROVIDER_LABEL[x.provider] ?? x.provider} stacked
          description={x.provider === "mock" ? "Pembayaran lewat simulasi ditandai Simulasi dan tidak masuk laporan uang masuk." : undefined}
          action={(
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <StatusBadge tone={x.active ? "success" : "locked"}>{x.active ? "Aktif" : "Nonaktif"}</StatusBadge>
              {x.provider === "mock" && <StatusBadge tone="warning">Simulasi</StatusBadge>}
            </span>
          )}>
          <Facts rows={[
            ["Cara bayar", x.channels.map((ch) => CHANNEL_LABEL[ch] ?? ch).join(", ")],
            ["Dibuat", when(x.createdAt)],
            ["Biaya", x.provider === "mock" ? "Simulasi tanpa biaya" : "Sesuai perjanjian dengan penyedia"],
          ]} />
          <Disclosure summary="Detail teknis">
            <Facts rows={[["Lingkungan", ENV_LABEL[x.environment] ?? x.environment], ["Awalan nomor referensi", x.orderPrefix]]} />
          </Disclosure>
        </FormSection>
      ))}
      <ProviderForm ctx={p.ctx} v={p.details} need={missing(p.details)} saved={p.details && `${when(p.details.updatedAt)}${p.details.updatedBy ? ` oleh ${p.details.updatedBy}` : ""}`}
        keyDays={Object.fromEntries(Object.entries(p.details?.keys ?? {}).map(([k, at]) => [k, when(at)]))} />
      </PengaturanFrame>
    </Main>
  );
}

export default function PengaturanBayarPage() {
  return <Suspense fallback={<Main><LoadingList rows={2} label="Memuat pengaturan pembayaran" /></Main>}><Body /></Suspense>;
}
