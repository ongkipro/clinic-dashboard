// Konsol Vendor › Tenant › Tambah Klinik (UX-40, PR-1, DEC-033): legal entity, first branch
// and the person who becomes the clinic's first Owner (contract contact). Onboarding staff
// and platform owners only; the database checks role, IP and the 10-minute step-up again.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PintuKhususScene } from "../../../../components/art/scenes";
import { consoleGate } from "../../_lib/server";
import { ConsoleShell, RefusedScreen } from "../../_lib/shell";
import { CreateTenantForm } from "./create-form";
import s from "../../_lib/console.module.css";

export const metadata: Metadata = { title: "Tambah Klinik" };

export default async function BuatTenantPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const may = gate.user.roles.some((r) => r === "onboarding" || r === "platform_owner");
  return (
    <ConsoleShell user={gate.user} current="/vendor/tenant" leaf="Tambah Klinik">
      <div className={s.page}>
        <div className={s.head}>
          <h1 className={s.title}>Tambah Klinik</h1>
          {may && <p className={s.lead}>Klinik baru berstatus Penyiapan sampai Owner bergabung.</p>}
        </div>
        {may ? (
          <div className={s.columns}>
            <div className={s.stack}><CreateTenantForm /></div>
            <div className={s.side}>
              <section className={`${s.box} ${s.guide}`} aria-labelledby="sesudah">
                <h2 id="sesudah" className={s.sectionTitle}>Setelah klinik ditambahkan</h2>
                <ol className={s.steps}>
                  <li>Pemilik Platform lain menyetujui undangan Owner.</li>
                  <li>Tautan undangan dikirim ke Owner. Tautan hanya tampil sekali dan berlaku 7 hari.</li>
                  <li>Owner bergabung, lalu menyetujui Perjanjian Pengolahan Data.</li>
                  <li>Onboarding dimulai dari halaman kliniknya.</li>
                </ol>
              </section>
            </div>
          </div>
        ) : (
          <div className={`${s.box} ${s.refusal}`} role="status">
            <PintuKhususScene />
            <p className={s.boxText}>
              <strong>Hanya Onboarding atau Pemilik Platform yang bisa menambahkan klinik.</strong> Minta Pemilik Platform menambahkan peran Onboarding untuk Anda.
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
