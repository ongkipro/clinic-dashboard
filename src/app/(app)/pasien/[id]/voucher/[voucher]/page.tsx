// Cetak Voucher (/pasien/[id]/voucher/[voucher], q-market-5): the voucher with its terms in readable type, for a patient who did not agree to promo messages or who
// stands at the counter. Same readers as the Voucher section (patient_vouchers decides); a voucher that is used, taken back or over is not printed.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../../auth/policy";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../../components/print/print-document";
import { ListPage } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { getPatient } from "../../../../../../modules/patients/patients";
import { type PatientVouchers, patientVouchers, voucherTerms } from "../../../../../../modules/promo/vouchers";
import { branchContact, withPhone } from "../../../../ruang/clinic-phone";
import { VOUCHER_READERS } from "../../tabs";

export const metadata: Metadata = { title: "Cetak Voucher", robots: { index: false, follow: false } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Props = { params: Promise<{ id: string; voucher: string }> };

async function Body({ params }: Props) {
  const { id, voucher } = await params;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const denied = <ListPage as="section" title="Cetak Voucher" state={{ kind: "permission", object: "voucher pasien", roles: VOUCHER_READERS as Role[] }} />;
  if (rc.kind === "blocked" || !VOUCHER_READERS.includes(rc.active.context.actingRole)) return denied;
  if (!UUID.test(id) || !UUID.test(voucher)) notFound();
  let d: PatientVouchers | null;
  let name: string | undefined;
  try {
    [name, d] = await withTenantContext(await appPool(), rc.active.context, async (db) => [(await getPatient(db, id))?.fullName, await patientVouchers(db, id)] as const);
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") notFound();
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return denied;
    throw e;
  }
  const v = d?.vouchers.find((x) => x.id === voucher);
  if (!v || !name) notFound();
  const back = { label: "Voucher pasien", href: `/pasien/${id}?bagian=voucher` };
  if (v.state !== "active") return <ListPage as="section" title="Cetak Voucher" back={back} state={{ kind: "blocked", reason: "Voucher ini tidak bisa dipakai lagi", unblock: "Lihat keadaannya di bagian Voucher" }} />;
  const now = `${new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Jakarta" }).format(new Date())} WIB`;
  const activeBranch = rc.active.context.activeBranchId;
  const contact = activeBranch ? await branchContact(activeBranch) : null;
  const branchName = activeBranch ? rc.active.branches.find((b) => b.id === activeBranch)?.name : undefined;
  const address = activeBranch
    ? [branchName ? `Diberikan di ${branchName}` : null, withPhone(contact?.address, contact?.phone)].filter(Boolean).join(", ") || null
    : null;
  return (
    <ListPage as="section" title="Cetak Voucher" back={back} state={{ kind: "rows" }} actionSlot={<PrintButton />} subtitle="Berikan ke pasien di kasir.">
      <PrintDocument clinic={rc.active.clinic.name} branch={v.branches.length ? v.branches.join(", ") : "Semua cabang"} address={address} title="Voucher Pasien" printedBy={rc.active.staffName} printedAt={now}>
        <table><tbody>
          <tr><th scope="row">Untuk</th><td>{name}</td></tr>
          <tr><th scope="row">Kode</th><td>{v.code}</td></tr>
          <tr><th scope="row">Isi dan syarat</th><td>{voucherTerms(v).map((t) => <div key={t}>{t}</div>)}</td></tr>
        </tbody></table>
      </PrintDocument>
    </ListPage>
  );
}

export default function CetakVoucherPage(p: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat voucher" />}><Body {...p} /></Suspense>
    </main>
  );
}
