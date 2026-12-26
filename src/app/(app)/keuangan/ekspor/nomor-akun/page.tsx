// Nomor Akun Akuntan (MF-9, 0562): the number the clinic's bookkeeper gives each account. It goes into the journal file and Berkas Akuntan, beside the account of the system.
import type { Metadata } from "next";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { withTenantContext } from "../../../../../db/rls/context";
import { PageTitle } from "../../../../../components/templates/templates";
import { EmptyState, LoadingList, PermissionState } from "../../../../../components/ui/states";
import { accountNumbers } from "../../../../../modules/accounting/file/numbers";
import { renderedContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { jakartaToday, lastMonth } from "../../period";
import { NumbersForm } from "./forms";

const TITLE = "Nomor Akun Akuntan";
export const metadata: Metadata = { title: TITLE };

async function Body() {
  await connection();
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || (c.actingRole !== "finance" && c.actingRole !== "owner")) return <PermissionState title={TITLE} object="nomor akun" page="/keuangan/ekspor/nomor-akun" role={c?.actingRole} />;
  const m = lastMonth(jakartaToday());
  const rows = await withTenantContext(await appPool(), c, (db) => accountNumbers(db, m.from, m.to));
  return (
    <>
      <PageTitle title={TITLE}
        subtitle="Isi nomor yang dipakai akuntan klinik di pembukuannya. Beberapa akun boleh memakai nomor yang sama. Nomor ini ikut di berkas jurnal, jurnalnya sendiri tidak berubah." />
      {rows.length === 0 ? <EmptyState message="Belum ada akun. Daftar akun terbentuk setelah transaksi pertama dibukukan." /> : <NumbersForm ctx={renderedContext(c)} rows={rows} />}
    </>
  );
}
export default function NomorAkunPage() {
  return <main className="@container grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={6} label="Memuat akun" />}><Body /></Suspense></main>;
}
