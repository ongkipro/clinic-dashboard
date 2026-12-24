"use server";
// Jadikan Lead (PLAN 4, PR-29): one press on a conversation makes its lead. lead_create (0107) takes the branch, the contact and the patient of
// the conversation and sets the source to WhatsApp; one open lead per conversation. Key rule of HYG-AUDIT-95/96: a refusal before the database
// and an unknown outcome keep n (same key), an answer of the database moves it.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { createLead } from "../../../modules/crm/leads/leads";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { nAfter } from "../kasir/retry";

export type ChatLeadState = { error?: string; n?: number };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASON: Record<string, string> = {
  open_lead_exists: "Sudah ada lead terbuka untuk pasien atau percakapan ini. Bila tidak terlihat di sini, lead itu ditangani staf lain.",
  "conversation not found": "Percakapan tidak ditemukan. Muat ulang halaman.",
};
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat membuat lead.",
  ERR_NOT_FOUND: "Percakapan tidak ditemukan. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mengubah lead.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");

export async function chatLeadAction(p: ChatLeadState, f: FormData): Promise<ChatLeadState> {
  const n = p.n ?? 0;
  const conversationId = str(f, "conversation");
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: "Tekan Jadikan Lead sekali lagi.", n: n + 1 };
  if (!UUID.test(conversationId)) return { error: COPY.ERR_NOT_FOUND, n };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n };
  let lead: string;
  try {
    lead = (await withTenantContext(await appPool(), rc.active.context, (db) => createLead(db, key, { source: "whatsapp", conversationId }))).leadId;
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return { error: "Klinik belum boleh menerima data sungguhan (persyaratan go-live belum lengkap).", n: nAfter(p, e) };
    if (e instanceof CommandError) return { error: REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? "Lead belum bisa dibuat. Muat ulang halaman.", n: nAfter(p, e) };
    console.error("pesan: lead failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Lead belum pasti tersimpan. Tekan Jadikan Lead lagi untuk memastikan.", n };
  }
  revalidatePath("/lead");
  revalidatePath(`/pesan/${conversationId}`); // Back shows Buka Lead, not the button again
  redirect(`/lead/${lead}?ok=created`);
}
