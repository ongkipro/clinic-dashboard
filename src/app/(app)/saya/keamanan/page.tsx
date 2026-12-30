// Saya › Profil & Keamanan (19 §2.16, DEC-033): every staff member and owner sees who is
// signed in (name, email, clinic, roles and branches of the active context), changes the
// password, manages the authenticator and sees active sessions. The profile comes from the
// request's active context (no new reader); the rest reads only this account's auth rows
// (server side, by the request's session).
import { cn } from "cn";
import { Globe, Pencil, Repeat } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { getAuth } from "../../../../auth/instance";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { FormFoot, FormRow, FormSection } from "../../../../components/templates/form-page";
import { PersonCell } from "../../../../components/templates/person";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { deviceLabel } from "../../../../auth/policy";
import { requestContext } from "../../../../modules/org/context/store";
import { SecurityPanel } from "../../../(auth)/security-panel";
import { SayaFrame } from "../frame";
import { roleAndBranch, sayaPages } from "../switches";
import { endOwnSessionAction } from "./actions";

export const metadata: Metadata = { title: "Profil & Keamanan" };

const when = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const linkCls = cn(buttonVariants({ variant: "outline" }), "no-underline");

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
  const switches = a ? roleAndBranch((await sayaPages(a)).pages) : [];
  const profile: [string, string][] = a
    ? [
        ["Nama", a.staffName],
        ["Email", me.email],
        ["Klinik", a.clinic.name],
        ["Peran aktif", ROLE_LABEL[a.context.actingRole]],
        ...(a.roles.length > 1 ? [["Peran yang dimiliki", a.roles.map((r) => ROLE_LABEL[r]).join(", ")] as [string, string]] : []),
        ["Cabang", a.tenantWide ? "Semua cabang" : a.branches.map((b) => b.name).join(", ") || "Belum ada cabang"],
      ]
    : [["Email", me.email]];
  const ownerSelf = a?.context.actingRole === "owner" && a.context.staffId ? `/staf/${a.context.staffId}` : null;
  const card = (
    <FormSection
      id="profil"
      title="Profil"
      description={a ? (a.context.actingRole === "owner" ? "Nama, peran, dan cabang staf diatur di Data Staf." : "Nama, peran, dan cabang diatur oleh Owner atau Admin Pusat. Email masuk diganti oleh Owner.") : undefined}
      foot={(switches.length > 0 || a?.context.actingRole === "doctor" || ownerSelf) && (
        <FormFoot>
          {ownerSelf && <Link href={ownerSelf} className={linkCls}><Pencil aria-hidden="true" />Perbaiki nama saya</Link>}
          {a?.context.actingRole === "doctor" && <Link href="/situs/dokter" className={linkCls}><Globe aria-hidden="true" />Atur profil saya di situs klinik</Link>}
          {switches.map((p) => <Link key={p.id} href={p.href} className={linkCls}><Repeat aria-hidden="true" />{p.label}</Link>)}
        </FormFoot>
      )}
    >
      {profile.map(([k, v]) => (
        <FormRow key={k} label={k}>
          {k === "Nama" ? <PersonCell name={v} role={a ? ROLE_LABEL[a.context.actingRole] : undefined} /> : <span className="text-sm [overflow-wrap:anywhere]">{v}</span>}
        </FormRow>
      ))}
    </FormSection>
  );
  return (
    <SecurityPanel
      lead={card}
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
  );
}

export default function Page() {
  return (
    <SayaFrame on="/saya/keamanan" body="fill">
      <Suspense fallback={<LoadingList rows={3} />}>
        <Body />
      </Suspense>
    </SayaFrame>
  );
}
