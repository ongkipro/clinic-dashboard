"use server";
// Saya › Ganti Klinik / Ganti Peran / Ganti Cabang (PR-84). The session and the account
// come from the request; the requested clinic, role or branch is re-validated against
// the account's memberships, recorded (org_actions) and then stored for this device.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Role } from "../../../auth/policy";
import { landingFor } from "../../../components/shell/nav";
import { switchTarget } from "../../../components/shell/switch-target";
import { activeContext, ContextSwitchError, serializeSelection, STALE_CONTEXT, staleContext, type SwitchRequest, switchContext } from "./context";
import { rememberClinic } from "../sign-in-look/device";
import { appPool, CONTEXT_COOKIE, requestContext } from "./store";
import { unsure } from "../../../lib/unsure";

export type SwitchState = { error?: string };

export async function switchAction(_prev: SwitchState, form: FormData): Promise<SwitchState> {
  const kind = form.get("kind");
  const value = form.get("value");
  if (typeof value !== "string" || value.length > 64) return { error: "Pilihan ini tidak dikenali. Muat ulang halaman, lalu pilih lagi." };
  let req: SwitchRequest;
  if (kind === "clinic") req = { kind, tenantId: value };
  else if (kind === "role") req = { kind, role: value };
  else if (kind === "branch") req = { kind, branchId: value === "semua" ? null : value };
  else return { error: "Pilihan ini tidak dikenali. Muat ulang halaman, lalu pilih lagi." };

  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: "Akun Anda belum punya peran atau cabang aktif." };
  if (staleContext(form, rc.active.context)) return { error: STALE_CONTEXT };
  let next;
  try {
    next = await switchContext(await appPool(), rc.accountId, rc.selection, req, rc.sessionId);
  } catch (e) {
    if (e instanceof ContextSwitchError) return { error: "Pilihan ini tidak tersedia untuk akun Anda." };
    return { error: unsure("ganti konteks", e, "Belum berhasil diganti. Coba lagi.") };
  }
  (await cookies()).set(CONTEXT_COOKIE, serializeSelection(next), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.APP_URL?.startsWith("https://") ?? true,
    path: "/",
    maxAge: 60 * 60 * 24 * 180,
  });
  if (req.kind === "clinic") {
    const there = await activeContext(await appPool(), rc.accountId, next, rc.sessionId);
    if (there) await rememberClinic(there.context);
  }
  // The question after a sign-in: from the clinic on to its branch, when there is one to choose, then to the page that was wanted.
  if (form.get("mulai") === "1" && req.kind === "clinic") {
    const there = await activeContext(await appPool(), rc.accountId, next, rc.sessionId);
    redirect(there && !there.tenantWide && there.branches.length > 1 ? "/saya/cabang?mulai=1" : switchTarget(next.role as Role, form.get("from")));
  }
  // A role begins on its own first page: the page before may not be one of its pages (AU-people-settings-7).
  if (req.kind === "role") redirect(landingFor(next.role as Role).href);
  // A branch switch sends the page the person was on (`from`: the header's switcher, Saya › Ganti Cabang); another clinic begins on Saya.
  redirect(req.kind === "branch" && form.has("from") ? switchTarget(next.role as Role, form.get("from")) : "/saya");
}
