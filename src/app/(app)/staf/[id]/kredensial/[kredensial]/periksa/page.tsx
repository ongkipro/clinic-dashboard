// Staf ▸ Periksa Sendiri (N07): the only Owner checks the STR or SIP of the facility head although they hold, recorded or invited it, because
// nobody else can. The database decides (credential_decidable answers "alone"; credential_verify_alone checks again when it is sent).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../../../auth/policy";
import { FormRow, FormSection } from "../../../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../../../components/templates/templates";
import { Button } from "../../../../../../../components/ui/button";
import { BlockedState, LoadingList, PermissionState, SuccessNotice } from "../../../../../../../components/ui/states";
import { loadStaffDetail, STAFF_READERS } from "../../../../../../../modules/org/staff/page-data";
import { DECIDE_BLOCKED, KIND_LABEL, PROFESSION_LABEL } from "../../../../kredensial-labels";
import { CheckStr } from "../../../../kredensial-forms";
import { VerifyAloneForm } from "../../forms";

export const metadata: Metadata = { title: "Periksa Izin" };
type Props = { params: Promise<{ id: string; kredensial: string }> };
const dateFmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
const day = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));

async function Body({ params }: Props) {
  const { id, kredensial } = await params;
  const d = await loadStaffDetail(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <PermissionState title="Periksa Izin" object="data staf" roles={STAFF_READERS as Role[]} />;
  const c = d.credentials.find((x) => x.id === kredensial);
  if (!c) notFound();
  const dec = d.decidable[c.id];
  const title = <PageTitle title={`Periksa ${KIND_LABEL[c.kind]} ${d.staff.name}`} back={{ label: d.staff.name, href: `/staf/${d.staff.staffId}?bagian=izin` }} />;
  // Saving refreshes this page, so the answer of the form is replaced by this one: it says the same after a reload.
  if (c.state === "verified") {
    return (
      <>
        {title}
        <SuccessNotice message="Izin ini sudah diperiksa dan berlaku." />
        <Button asChild className="justify-self-start"><Link href={`/staf/${d.staff.staffId}?bagian=izin`} className="no-underline">Lihat Data Staf</Link></Button>
      </>
    );
  }
  if (dec?.why !== "alone") {
    return (
      <>
        {title}
        <BlockedState reason={c.state === "pending" ? "Izin ini tidak Anda periksa di sini" : "Izin ini sudah tidak menunggu pemeriksaan"}
          unblock={dec?.ok ? "Pakai tombol Verifikasi di halaman staf" : (dec?.why && DECIDE_BLOCKED[dec.why]) || "Buka halaman staf untuk melihat keadaannya"} />
      </>
    );
  }
  const facts: [string, string][] = [
    ["Nama", d.staff.name], ["Nomor", c.number], ["Profesi", PROFESSION_LABEL[c.profession]], ["Penerbit", c.issuer],
    ["Berlaku", `${day(c.validFrom)} sampai ${c.expiresOn ? day(c.expiresOn) : "seumur hidup"}`],
    ...(c.branchId ? [["Cabang", d.branches.find((b) => b.id === c.branchId)?.name ?? "Cabang lain"] as [string, string]] : []),
  ];
  return (
    <>
      {title}
      <p className="m-0 max-w-prose text-sm text-muted-foreground">Biasanya orang lain yang memeriksa izin Penanggung Jawab Klinik. Di klinik ini belum ada orang lain yang bisa, jadi Owner boleh memeriksanya sendiri dengan menyimpan berkas dan catatan.</p>
      <FormSection title="Cocokkan dengan izin asli">
        {facts.map(([k, v]) => <FormRow key={k} label={k}><p className="m-0 text-sm [overflow-wrap:anywhere]">{v}</p></FormRow>)}
      </FormSection>
      <CheckStr />
      <VerifyAloneForm staffId={d.staff.staffId} credentialId={c.id} ctx={d.ctx} />
    </>
  );
}

export default function PeriksaIzinPage(props: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}>
        <Body {...props} />
      </Suspense>
    </main>
  );
}
