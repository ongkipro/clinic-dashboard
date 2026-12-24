// Konsol Pengelola › Gangguan & Pengumuman › Buat Baru: a draft. A clinic reads nothing until it is published on the next page.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { TenantRow } from "../../tenant/tenant-list";
import { call, consoleGate } from "../../_lib/server";
import { ConsoleShell, PageHead, PermissionState, RefusedScreen } from "../../_lib/shell";
import s from "../../_lib/console.module.css";
import { NoticeForm } from "../notice-form";
import { HREF, toPicker } from "../words";

const TITLE = "Buat Gangguan atau Pengumuman";
export const metadata: Metadata = { title: TITLE };

export default async function NoticeNewPage({ searchParams }: { searchParams: Promise<{ tenant?: string | string[] }> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF} leaf="Buat Baru">{body}</ConsoleShell>;
  if (!gate.user.roles.some((r) => r === "platform_owner" || r === "support")) return shell(<PermissionState title={TITLE} />);
  const r = await call<{ rows: TenantRow[] }>("vendor_console_tenants", gate.caller);
  if (!r.ok) return <RefusedScreen reason={r.reason ?? "forbidden"} />;
  const clinics = r.data.rows.filter((t) => t.state !== "closed").map((t) => ({ id: t.id, name: t.name }));
  const from = (await searchParams).tenant;
  return shell(
    <div className={s.page}>
      <PageHead href={HREF} title={TITLE} lead="Disimpan sebagai draf dulu. Klinik baru membacanya setelah diterbitkan." />
      <NoticeForm clinics={clinics} now={toPicker(new Date())} owner={gate.user.roles.includes("platform_owner")} chosen={typeof from === "string" && clinics.some((c) => c.id === from) ? from : undefined} />
    </div>,
  );
}
