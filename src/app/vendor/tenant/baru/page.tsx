// Konsol Vendor › Tenant › Tambah Klinik (UX-40, PR-1, DEC-033): legal entity, first branch
// and the person who becomes the clinic's first Owner (contract contact). Onboarding staff
// and platform owners only; the database checks role, IP and the 10-minute step-up again.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FormColumns, FormSection } from "../../../../components/templates/form-page";
import { buttonVariants } from "../../../../components/ui/button";
import { Notice } from "../../../../components/ui/notice";
import { EmptyState } from "../../../../components/ui/states";
import { PintuKhususScene } from "../../_lib/scene";
import { demoApplication } from "../../../../modules/vendor/demo/demo";
import { consoleGate, vendorPool } from "../../_lib/server";
import { ConsoleShell, PageHead, RefusedScreen } from "../../_lib/shell";
import { CreateTenantForm } from "./create-form";
import { MUTED } from "../parts";

export const metadata: Metadata = { title: "Tambah Klinik" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async function BuatTenantPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const may = gate.user.roles.some((r) => r === "onboarding" || r === "platform_owner");
  // ?demo=<id>: only an application that has no clinic yet and still has its data; anything else opens the empty form.
  const from = (await searchParams).demo;
  const d = may && typeof from === "string" && UUID.test(from) ? await demoApplication(await vendorPool(), gate.caller, from) : null;
  const a = d?.ok && !d.data.application.cleared_at && !d.data.application.tenant_id ? d.data.application : null;
  return (
    <ConsoleShell user={gate.user} current="/vendor/tenant" leaf="Tambah Klinik">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead href="/vendor/tenant" title="Tambah Klinik" lead={may ? (a ? `Dari pengajuan ${a.clinic_name}, ${a.city}. Cocokkan dengan kontrak sebelum disimpan.` : "Isi sesuai kontrak. Owner diundang setelah Pemilik Platform menyetujui.") : undefined} />
        {may ? (
          <FormColumns side={
            <FormSection id="sesudah" title="Setelah klinik ditambahkan" stacked>
              <ol className="m-0 grid min-w-0 list-decimal gap-3 pl-5 text-sm text-foreground marker:font-semibold marker:text-tint-ink">
                <li>Pemilik Platform menyetujui undangan Owner. Pembuat undangan tidak bisa menyetujuinya sendiri.</li>
                <li>Tautan undangan dikirim ke Owner. Tautan hanya tampil sekali dan berlaku 7 hari.</li>
                <li>Owner bergabung, lalu menyetujui Perjanjian Pengolahan Data.</li>
                <li>Penyiapan dimulai dari halaman kliniknya.</li>
              </ol>
            </FormSection>
          }>
            {from !== undefined && !a && <Notice tone="warning">Pengajuan demo ini tidak bisa dipakai lagi: sudah menjadi klinik atau datanya sudah dihapus. Isi formulir dari awal.</Notice>}
            <CreateTenantForm demo={a && { id: a.id, branchName: `Cabang ${a.city}`, ...(a.contact_role === "owner" ? { ownerName: a.contact_name, ownerEmail: a.email ?? "" } : { ownerName: "", ownerEmail: "" }) }} />
          </FormColumns>
        ) : (
          <EmptyState message="Hanya peran Penyiapan Klinik atau Pemilik Platform yang bisa menambahkan klinik." art={<PintuKhususScene />}>
            <p className={MUTED}>Minta Pemilik Platform menambahkan peran itu untuk Anda.</p>
            <Link prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} mt-1 no-underline`} href="/vendor/tenant">
              Buka Klinik
            </Link>
          </EmptyState>
        )}
      </div>
    </ConsoleShell>
  );
}
