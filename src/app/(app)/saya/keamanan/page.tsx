// Saya › Profil & Keamanan (19 §2.16, DEC-033): every staff member and owner sees who is
// signed in (name, email, clinic, roles and branches of the active context), changes the
// password, manages the authenticator and sees active sessions. The profile comes from the
// request's active context (no new reader); the rest reads only this account's auth rows
// (server side, by the request's session).
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { getAuth } from "../../../../auth/instance";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { deviceLabel } from "../../../../auth/policy";
import { requestContext } from "../../../../modules/org/context/store";
import { SecurityPanel } from "../../../(auth)/security-panel";
import { endOwnSessionAction } from "./actions";

export const metadata: Metadata = { title: "Profil & Keamanan — Clinic Dashboard" };

const when = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

async function Body() {
  await connection();
  const auth = await getAuth();
  const h = await headers();
  const gate = await auth.checkSession(h);
  if (gate.gate === "anonymous") redirect("/masuk");
  if (gate.gate === "enrol_totp") redirect("/aktifkan-2fa");
  if (gate.gate === "locked") redirect("/terkunci");
  const me = await auth.ownSecurity(h);
  if (!me) redirect("/masuk");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const a = rc.kind === "ok" ? rc.active : null;
  const profile: [string, string][] = a
    ? [
        ["Nama", a.staffName],
        ["Email", me.email],
        ["Klinik", a.clinic.name],
        ["Peran aktif", ROLE_LABEL[a.context.actingRole]],
        ...(a.roles.length > 1 ? [["Peran yang dimiliki", a.roles.map((r) => ROLE_LABEL[r]).join(", ")] as [string, string]] : []),
        ["Cabang", a.tenantWide ? "Semua cabang" : a.branches.map((b) => b.name).join(", ") || "—"],
      ]
    : [["Email", me.email]];
  return (
    <>
      <section aria-labelledby="profil" className="grid min-w-0 gap-2">
        <h2 id="profil" className="m-0 text-base font-semibold text-foreground">Profil</h2>
        <dl className="m-0 grid min-w-0 gap-0 rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
          {profile.map(([k, v]) => (
            <div key={k} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-b border-[var(--separator)] px-4 py-2 last:border-b-0 [border-bottom-width:0.5px]">
              <dt className="text-sm text-muted-foreground">{k}</dt>
              <dd className="m-0 min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{v}</dd>
            </div>
          ))}
        </dl>
        {a && (
          <p className="m-0 text-sm text-muted-foreground">
            {a.roles.length > 1 || a.branches.length > 1 ? "Ganti peran atau cabang di Saya. " : ""}Peran dan cabang diatur oleh Owner atau Admin Pusat.
          </p>
        )}
      </section>
      <SecurityPanel
        here="/saya/keamanan"
        enrolPath="/aktifkan-2fa"
        email={me.email}
        totpEnabled={me.totpEnabled}
        totpRequired={me.totpRequired}
        sessions={me.sessions.map((x) => ({
          id: x.id,
          // No user agent only means the browser was not detected, not an unknown intruder.
          device: x.userAgent ? deviceLabel(x.userAgent) : "Perangkat lain (peramban tidak terdeteksi)",
          ip: x.ipAddress,
          since: `${when.format(x.createdAt)} WIB`,
          current: x.current,
        }))}
        endSession={endOwnSessionAction}
      />
    </>
  );
}

export default function Page() {
  return (
    <main className="mx-auto grid w-full max-w-[760px] min-w-0 gap-4">
      <PageTitle title="Profil & Keamanan" />
      <Suspense fallback={<LoadingList rows={3} />}>
        <Body />
      </Suspense>
    </main>
  );
}
