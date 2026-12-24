// Kasir ▸ Paket & Saldo (UX-13, 19:111; T-076): find a patient (name or MRN, POST only: HYG-AUDIT-106) → their packages and balance. Admin pusat
// sees only Isi Paket (the package templates).
import { CalendarClock, ListChecks } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { Main, NotOkState } from "../frame";
import { READERS, EDITORS, EXTENDERS, loadSearch } from "./data";
import { ReversalsWaiting } from "./koreksi-sesi/list";
import { BalanceSearch } from "./search";

export const metadata: Metadata = { title: "Paket & Saldo — Kasir — Clinic Dashboard" };

async function Body() {
  const d = await loadSearch();
  // Only a role that may edit package contents gets the Isi Paket way out; any other role sees the plain permission state.
  if (d.kind === "forbidden" && d.editor) {
    return (
      <ListPage as="section" title="Paket & Saldo" subtitle="Paket dan saldo pasien dibuka oleh kasir." state={{ kind: "empty", message: "Kelola isi paket di Isi Paket." }}
        primaryAction={{ label: "Isi Paket", href: "/kasir/paket-saldo/isi-paket", icon: <ListChecks aria-hidden="true" /> }} />
    );
  }
  if (d.kind !== "ok") return <NotOkState d={d} title="Paket & Saldo" page="/kasir/paket-saldo" roles={[...READERS] as Role[]} />;
  return (
    <ListPage as="section" title="Paket & Saldo" subtitle="Paket, saldo, dan DP booking milik pasien."
      secondary={[
        ...(EXTENDERS.has(d.role) ? [{ label: "Akan Berakhir", href: "/kasir/paket-saldo/akan-berakhir", icon: <CalendarClock aria-hidden="true" /> }] : []),
        ...(EDITORS.has(d.role) ? [{ label: "Isi Paket", href: "/kasir/paket-saldo/isi-paket", icon: <ListChecks aria-hidden="true" /> }] : []),
      ]} state={{ kind: "rows" }}>
      <BalanceSearch ctx={d.ctx} />
    </ListPage>
  );
}

// No search parameter is read (HYG-AUDIT-106): a `cari` in an old link is ignored.
export default function PaketSaldoPage() {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body /></Suspense><Suspense fallback={null}><ReversalsWaiting /></Suspense></Main>;
}
