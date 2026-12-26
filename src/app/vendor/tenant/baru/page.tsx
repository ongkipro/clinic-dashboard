// Konsol Vendor › Tenant › Tambah Klinik (UX-40, PR-1, DEC-033): legal entity, first branch
// and the person who becomes the clinic's first Owner (contract contact). Onboarding staff
// and platform owners only; the database checks role, IP and the 10-minute step-up again.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PintuKhususScene } from "../../_lib/scene";
import { demoApplication } from "../../../../modules/vendor/demo/demo";
import { consoleGate, vendorPool } from "../../_lib/server";
import { ConsoleShell, PageHead, RefusedScreen } from "../../_lib/shell";
import { CreateTenantForm } from "./create-form";
import s from "../../_lib/console.module.css";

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
      <div className={s.page}>
        <PageHead href="/vendor/tenant" title="Tambah Klinik" lead={may ? (a ? `Dari pengajuan ${a.clinic_name}, ${a.city}. Cocokkan dengan kontrak sebelum disimpan.` : "Isi sesuai kontrak. Owner diundang setelah Pemilik Platform menyetujui.") : undefined} />
        {may ? (
          <div className={s.columns}>
            <div className={s.stack}>
              {from !== undefined && !a && <p className={s.warnNotice}>Pengajuan demo ini tidak bisa dipakai lagi: sudah menjadi klinik atau datanya sudah dihapus. Isi formulir dari awal.</p>}
              <CreateTenantForm demo={a && { id: a.id, branchName: `Cabang ${a.city}`, ...(a.contact_role === "owner" ? { ownerName: a.contact_name, ownerEmail: a.email ?? "" } : { ownerName: "", ownerEmail: "" }) }} />
            </div>
            <div className={s.side}>
              <section className={`${s.box} ${s.guide}`} aria-labelledby="sesudah">
                <h2 id="sesudah" className={s.sectionTitle}>Setelah klinik ditambahkan</h2>
                <ol className={s.steps}>
                  <li>Pemilik Platform menyetujui undangan Owner. Pembuat undangan tidak bisa menyetujuinya sendiri.</li>
                  <li>Tautan undangan dikirim ke Owner. Tautan hanya tampil sekali dan berlaku 7 hari.</li>
                  <li>Owner bergabung, lalu menyetujui Perjanjian Pengolahan Data.</li>
                  <li>Penyiapan dimulai dari halaman kliniknya.</li>
                </ol>
              </section>
            </div>
          </div>
        ) : (
          <div className={`${s.box} ${s.refusal}`} role="status">
            <PintuKhususScene />
            <p className={s.boxText}>
              <strong>Hanya peran Penyiapan Klinik atau Pemilik Platform yang bisa menambahkan klinik.</strong> Minta Pemilik Platform menambahkan peran itu untuk Anda.
            </p>
            <Link prefetch={false} className={s.plain} href="/vendor/tenant">
              Buka Klinik
            </Link>
          </div>
        )}
      </div>
    </ConsoleShell>
  );
}
