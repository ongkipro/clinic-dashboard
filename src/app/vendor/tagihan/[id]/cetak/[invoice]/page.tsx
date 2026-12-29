// Konsol Vendor › Tagihan Server › Klinik › Cetak (AU-growth-vendor-14, 0604): one bill as an A4 paper, to print or save as PDF and send to the clinic. Same roles as the bill itself.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { buttonVariants } from "../../../../../../components/ui/button";
import { PrintButton } from "../../../../../../components/print/print-button";
import { billTitle, ServerBill } from "../../../../../../components/print/server-bill";
import { billPaper } from "../../../../../../modules/vendor/billing/console";
import { consoleGate, vendorPool } from "../../../../_lib/server";
import { ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen } from "../../../../_lib/shell";
import { when } from "../../../labels";

export const metadata: Metadata = { title: "Cetak Tagihan" };
const HREF = "/vendor/tagihan";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async function CetakTagihanPage({ params }: { params: Promise<{ id: string; invoice: string }> }) {
  const { id, invoice } = await params;
  if (!UUID.test(id) || !UUID.test(invoice)) notFound();
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const permission = () => <ConsoleShell user={gate.user} current={HREF}><PermissionState title="Tagihan Server" href={HREF} /></ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return permission();
  const r = await billPaper(await vendorPool(), gate.caller, id, invoice);
  if (!r.ok && r.code === "ERR_NOT_FOUND") notFound();
  if (!r.ok && r.reason === "role_not_held") return permission();
  if (!r.ok) return <RefusedScreen reason={r.reason ?? "forbidden"} />;
  const b = r.data.bill;
  return (
    <ConsoleShell user={gate.user} current={HREF} leaf={b.number}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead href={HREF} title={billTitle(b)} lead={b.buyer.name}
          actions={<><Link prefetch={false} className={`${buttonVariants({ variant: "outline" })} no-underline`} href={`/vendor/tagihan/${id}`}>Kembali ke Tagihan Klinik</Link><PrintButton /></>} />
        <ServerBill bill={b} printedBy={r.data.by} printedAt={when(new Date().toISOString())} />
      </div>
    </ConsoleShell>
  );
}
