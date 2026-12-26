// Pendaftaran Pasien (UX-4, 19:53, PR-5, T-037): two steps, search first, then register. FO/cashier and central CS
// only (the database decides as well); central CS on "Semua Cabang" chooses the registration branch.
// Before the clinic has started nothing can be registered: the page says so instead of showing the form.
// ?lead=<id> (from Buat Janji of a lead): the result then leads back to that lead's booking with the new patient.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { registrationState } from "../../../../modules/patients/patients";
import { leadGet } from "../../../../modules/crm/leads/leads";
import { Registration } from "./forms";

export const metadata: Metadata = { title: "Pendaftaran Pasien" };
const REGISTRARS = ["fo_cashier", "central_cs"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Props = { searchParams: Promise<{ lead?: string | string[] }> };
const Main = ({ children }: { children: React.ReactNode }) => (
  <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
    <PageTitle title="Pendaftaran Pasien" subtitle="Cari dulu. Bila belum ada, isi data pasien baru." />
    {children}
  </main>
);

async function Body({ searchParams }: Props) {
  const { lead } = await searchParams;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  // The title stays (NAV-1): only the page's controls are absent for a role that may not register.
  if (rc.kind === "blocked" || !REGISTRARS.includes(rc.active.context.actingRole)) {
    return (
      <Main>
        <PermissionState object="pendaftaran pasien" page="/pasien/baru" role={rc.kind === "ok" ? rc.active.context.actingRole : undefined} />
      </Main>
    );
  }
  // Why it is closed stands here before anything is typed (GAPS N03.2); registerAction and the database refuse again.
  const state = await withTenantContext(await appPool(), rc.active.context, registrationState);
  if (state !== "open") {
    return (
      <Main>
        {state === "not_live"
          ? <BlockedState reason="Klinik belum mulai beroperasi" unblock="Pendaftaran pasien dibuka setelah persiapan selesai" />
          : <BlockedState reason="Pasien baru belum bisa didaftarkan: klinik belum dibuka, sedang ditangguhkan, atau sudah berhenti" unblock="Keterangannya ada di bagian atas halaman" />}
      </Main>
    );
  }
  const ctx = renderedContext(rc.active.context);
  const needsBranch = !rc.active.context.activeBranchId;
  // only central CS books from a lead (lead/[id]/janji) of the two roles here; the lead also says where the patient heard of the clinic
  const from = rc.active.context.actingRole === "central_cs" && typeof lead === "string" && UUID.test(lead) ? lead : undefined;
  const source = from && await withTenantContext(await appPool(), rc.active.context, (db) => leadGet(db, from)).then((x) => x.lead.source, () => undefined);
  return (
    <Main>
      <Registration ctx={ctx} branches={rc.active.branches.filter((b) => !b.closed)} needsBranch={needsBranch} lead={from} source={source} />
    </Main>
  );
}

export default function Page(props: Props) {
  return (
    <Suspense fallback={<Main><LoadingList label="Memuat" /></Main>}>
      <Body {...props} />
    </Suspense>
  );
}
