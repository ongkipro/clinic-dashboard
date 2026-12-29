// Konsol Vendor › Keamanan (DEC-033): the same self-service as the clinic app's Profil &
// Keamanan, on the vendor surface (its own auth API, cookies and sessions). Every vendor
// account requires TOTP, so the authenticator can be replaced but never turned off.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { FormRow, FormSection } from "../../../components/templates/form-page";
import { PersonCell } from "../../../components/templates/person";
import { deviceLabel } from "../../../auth/policy";
import { sessionSince } from "../../(auth)/session-since";
import { consoleGate, vendorAuth } from "../_lib/server";
import { ConsoleShell, PageHead, RefusedScreen, VENDOR_ROLE_LABEL } from "../_lib/shell";
import { VendorSecurity } from "./vendor-security";

export const metadata: Metadata = { title: "Keamanan Akun" };

export default async function VendorKeamananPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const me = await (await vendorAuth()).ownSecurity(await headers());
  if (!me) redirect("/vendor/masuk");
  const value = "text-sm [overflow-wrap:anywhere]";
  const profile = (
    <FormSection title="Profil">
      <FormRow label="Nama"><PersonCell name={gate.user.name} /></FormRow>
      <FormRow label="Email"><span className={value}>{me.email}</span></FormRow>
      <FormRow label="Peran"><span className={value}>{gate.user.roles.map((r) => VENDOR_ROLE_LABEL[r]).join(", ")}</span></FormRow>
    </FormSection>
  );
  return (
    <ConsoleShell user={gate.user} current="/vendor/keamanan">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead href="/vendor/keamanan" title="Keamanan Akun" lead={me.email} />
        <VendorSecurity
          lead={profile}
          email={me.email}
          totpEnabled={me.totpEnabled}
          sessions={me.sessions.map((x) => ({ id: x.id, device: deviceLabel(x.userAgent), ip: x.ipAddress, since: sessionSince(x.createdAt), current: x.current }))}
        />
      </div>
    </ConsoleShell>
  );
}
