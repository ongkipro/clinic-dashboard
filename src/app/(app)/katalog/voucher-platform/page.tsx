// Voucher Platform (MF-6, 0529): the platforms whose vouchers the clinic takes and what is sold there. The owner switches a platform; Admin Pusat and Marketing keep the offers.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { FormSection } from "../../../../components/templates/form-page";
import { PageTitle } from "../../../../components/templates/templates";
import { EmptyState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { rp } from "../../kasir/labels";
import { loadPlatforms } from "./data";
import { AddOffer, AddPlatform, EndOffer, SwitchPlatform } from "./forms";

export const metadata: Metadata = { title: "Voucher Platform" };

async function Body() {
  const d = await loadPlatforms();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Voucher Platform" object="Voucher Platform" page="/katalog/voucher-platform" role={d.role} />;
  const owner = d.ctx.r === "owner";
  return (
    <>
      <PageTitle title="Voucher Platform" subtitle="Pasien membeli di platform, lalu menunjukkan kodenya di Kasir. Platform mencairkan uangnya ke klinik, dikurangi potongannya."
        actionSlot={owner ? <AddPlatform ctx={d.ctx} /> : undefined} />
      {d.platforms.length === 0 && (
        <EmptyState message={owner ? "Belum ada platform, jadi Kasir belum menerima voucher. Tambahkan platform tempat klinik berjualan." : "Belum ada platform, jadi Kasir belum menerima voucher. Platform dinyalakan oleh Owner."} />
      )}
      {d.platforms.map((p) => (
        <FormSection key={p.id} title={p.name} stacked description={p.active ? undefined : "Kasir tidak menerima vouchernya."} action={(
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            <span className="flex min-h-9 items-center"><StatusBadge tone={p.active ? "success" : "neutral"}>{p.active ? "Aktif" : "Mati"}</StatusBadge></span>
            {p.active && <AddOffer ctx={d.ctx} platform={p.id} name={p.name} treatments={d.treatments} />}
            {owner && <SwitchPlatform ctx={d.ctx} id={p.id} name={p.name} active={p.active} />}
          </div>
        )}>
          {p.offers.length === 0
            ? <p className="m-0 text-sm text-muted-foreground">Belum ada penawaran. Tanpa penawaran, voucher membayar tagihan dengan harga biasa klinik.</p>
            : (
              <DataTable caption={`Penawaran ${p.name}`} from="48em" rows={p.offers} rowKey={(r) => r.id} columns={[
                { id: "nama", label: "Penawaran", cell: (r) => <ItemCell name={r.name} badge={r.active ? undefined : <StatusBadge tone="neutral">Berakhir</StatusBadge>} /> },
                { id: "item", label: "Tindakan", cell: (r) => r.item ?? "Tidak aktif di katalog" },
                { id: "harga", label: "Harga di platform", numeric: true, cell: (r) => rp(r.price) },
                { id: "dipakai", label: "Dipakai", numeric: true, cell: (r) => `${r.used} kali` },
                { id: "aksi", label: "Aksi", numeric: true, cell: (r) => (r.active ? <EndOffer ctx={d.ctx} offer={r.id} name={r.name} /> : null) },
              ]} />
            )}
        </FormSection>
      ))}
    </>
  );
}

export default function VoucherPlatformPage() {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={3} />}><Body /></Suspense></main>;
}
