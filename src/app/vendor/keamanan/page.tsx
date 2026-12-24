// Konsol Vendor › Keamanan (DEC-033): the same self-service as the clinic app's Profil &
// Keamanan, on the vendor surface (its own auth API, cookies and sessions). Every vendor
// account requires TOTP, so the authenticator can be replaced but never turned off.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { deviceLabel } from "../../../auth/policy";
import { sessionSince } from "../../(auth)/session-since";
import { consoleGate, vendorAuth } from "../_lib/server";
import { ConsoleShell, RefusedScreen } from "../_lib/shell";
import { VendorSecurity } from "./vendor-security";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Keamanan Akun" };

export default async function VendorKeamananPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const me = await (await vendorAuth()).ownSecurity(await headers());
  if (!me) redirect("/vendor/masuk");
  return (
    <ConsoleShell user={gate.user} current="/vendor/keamanan">
      <div className={s.page}>
        <div className={s.head}>
          <h1 className={s.title}>Keamanan Akun</h1>
          <p className={s.lead}>{me.email}</p>
        </div>
        <VendorSecurity
          email={me.email}
          totpEnabled={me.totpEnabled}
          sessions={me.sessions.map((x) => ({ id: x.id, device: deviceLabel(x.userAgent), ip: x.ipAddress, since: sessionSince(x.createdAt), current: x.current }))}
        />
      </div>
    </ConsoleShell>
  );
}
