// Konsol Pengelola › Tim (UX-46, HYG-003, DEC-036; access review 0400): KlinikMu staff with roles,
// state and TOTP enrolment; open invitations; Undang; Nonaktifkan / Aktifkan Kembali.
// Platform owner only (19 §3); other roles see a permission state. Names and emails are
// rendered as React text only.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Notice } from "../../../components/ui/notice";
import { PintuKhususScene } from "../_lib/scene";
import { listTeam } from "../../../modules/vendor/team/team";
import { consoleGate, vendorPool } from "../_lib/server";
import { Attentions, ConsoleShell, pageName, PermissionState, RefusedScreen, whenWib } from "../_lib/shell";
import { gaps, unused } from "./model";
import { TeamView } from "./team-view";

export const metadata: Metadata = { title: "Tim" };

// HYG-AUDIT-50: the notice a write leads to (a fixed code, never text from the URL).
const DONE: Record<string, string> = { peran: "Peran anggota tersimpan.", akses: "Akses dicatat masih diperlukan." };

export default async function TimVendorPage({ searchParams }: { searchParams: Promise<{ ok?: string | string[] }> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  if (!gate.user.roles.includes("platform_owner")) {
    return (
      <ConsoleShell user={gate.user} current="/vendor/tim">
        <PermissionState title="Tim" href="/vendor/tim" art={<PintuKhususScene />} />
      </ConsoleShell>
    );
  }
  const r = await listTeam(await vendorPool(), gate.caller);
  if (!r.ok) throw new Error("vendor_console_staff_list refused");
  const now = new Date();
  const due = r.data.staff.filter((m) => m.review_due && m.id !== r.data.me).length;
  return (
    <ConsoleShell user={gate.user} current="/vendor/tim">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <TeamView
          title={pageName("/vendor/tim")}
          lead="Orang KlinikMu yang bisa membuka konsol ini, perannya, dan kapan aksesnya terakhir dipakai."
          me={r.data.me}
          staff={r.data.staff.toSorted((a, b) => Number(b.state === "active") - Number(a.state === "active")).map((m) => ({ ...m, unused: unused(m, now), seen: m.last_seen ? whenWib(m.last_seen) : "Belum pernah", reviewed: m.reviewed_at ? whenWib(m.reviewed_at) : "Belum waktunya" }))}
          done={((k) => (Object.hasOwn(DONE, k) ? DONE[k] : undefined))(String((await searchParams).ok))}
          invitations={r.data.invitations.map((i) => ({ ...i, expires: whenWib(i.expires_at) }))}
        >
          {gaps(r.data.staff).map((text) => <Notice key={text} tone="warning">{text}</Notice>)}
          <Attentions items={[due > 0 && { text: `${due} anggota perlu diperiksa aksesnya. Buka menu di barisnya, lalu pilih Periksa Akses.` }]} />
        </TeamView>
      </div>
    </ConsoleShell>
  );
}
