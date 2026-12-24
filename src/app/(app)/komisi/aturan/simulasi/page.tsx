// Simulasi Komisi (UX-16, 19 §2.10 "uji aturan"): what each contributor would earn on a sale; it saves nothing. The staff list comes only to the
// owner and finance (commission_rules_list), and without a contributor there is nothing to compute.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { ListPage } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { RULE_READERS, loadRules } from "../../data";
import { SimulatorForm } from "../../forms";

export const metadata: Metadata = { title: "Simulasi Komisi — Clinic Dashboard" };
const TITLE = "Simulasi Komisi";
const BACK = { label: "Aturan Komisi", href: "/komisi/aturan" };

async function Body() {
  const d = await loadRules();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "permission", object: "aturan komisi", page: "/komisi/aturan", roles: [...RULE_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "error", message: "Aturan komisi belum bisa dimuat.", retryHref: "/komisi/aturan/simulasi" }} />;
  return (
    <ListPage as="section" title={TITLE} subtitle="Coba hitung komisi sebuah penjualan. Tidak ada yang tersimpan." back={BACK} state={{ kind: "rows" }}>
      {d.d.staff.length > 0 && d.items.length > 0
        ? <SimulatorForm ctx={d.ctx} items={d.items} staff={d.d.staff} />
        : d.d.can_prepare
          ? <BlockedState reason="Belum ada item atau staf untuk disimulasikan" unblock="Tambahkan item di Katalog & Harga dan staf di Data Staf" />
          : <BlockedState reason="Simulasi butuh daftar staf, yang tidak tampil untuk peran ini" unblock="Owner atau Keuangan dapat menjalankannya" />}
    </ListPage>
  );
}

export default function SimulasiKomisiPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}
