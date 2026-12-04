// Konsol Vendor › Tim Vendor (UX-46 minimal, HYG-003, DEC-036): vendor staff with roles,
// state and TOTP enrolment; open invitations; Undang; Nonaktifkan / Aktifkan Kembali.
// Platform owner only (19 §3); other roles see a permission state. Names and emails are
// rendered as React text only.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { listTeam } from "../../../modules/vendor/team/team";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, RefusedScreen, whenWib } from "../_lib/shell";
import { TeamView } from "./team-view";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Tim Vendor" };

// HYG-AUDIT-50: the notice a write leads to (a fixed code, never text from the URL).
const DONE: Record<string, string> = { peran: "Peran anggota tersimpan." };

export default async function TimVendorPage({ searchParams }: { searchParams: Promise<{ ok?: string | string[] }> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  if (!gate.user.roles.includes("platform_owner")) {
    return (
      <ConsoleShell user={gate.user} current="/vendor/tim">
        <div className={`${s.page} ${s.narrow}`}>
          <h1 className={s.title}>Tim Vendor</h1>
          <div className={s.box} role="status">
            <p className={s.boxText}>
              <strong>Hanya Pemilik Platform yang mengelola Tim Vendor.</strong> Hubungi Pemilik Platform untuk menambah atau mengubah anggota.
            </p>
          </div>
        </div>
      </ConsoleShell>
    );
  }
  const r = await listTeam(await vendorPool(), gate.caller);
  if (!r.ok) throw new Error("vendor_console_staff_list refused");
  return (
    <ConsoleShell user={gate.user} current="/vendor/tim">
      <div className={s.page}>
        <div className={s.head}>
          <h1 className={s.title}>Tim Vendor</h1>
          <p className={s.lead}>Staf vendor, peran, dan status autentikator. Undangan berlaku 7 hari.</p>
        </div>
        <TeamView
          me={r.data.me}
          staff={r.data.staff}
          done={((k) => (Object.hasOwn(DONE, k) ? DONE[k] : undefined))(String((await searchParams).ok))}
          invitations={r.data.invitations.map((i) => ({ ...i, expires: whenWib(i.expires_at) }))}
        />
      </div>
    </ConsoleShell>
  );
}
