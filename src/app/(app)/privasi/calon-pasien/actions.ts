"use server";
// Permintaan Calon Pasien actions (ACCESS-12, -13, -30). askContactAction: whoever reads the lead or the chat passes the request on.
// decideContactAction: the privacy officer clears, holds, declines or answers. Both refuse a form of another context first (HYG-009 B2-1) and
// carry the form's key: new after an answer of the database, kept before it and after an unknown outcome (HYG-AUDIT-95/96).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { EncryptionUnavailableError } from "../../../../lib/keys/runtime";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type ContactDecision, decideContact, requestContactClearing } from "../../../../modules/privacy/contacts/contacts";
import { nAfter } from "../../kasir/retry";
import { CONTACTS, DECLINED, HELD, METHOD, TOLD } from "./labels";

export type ContactFormState = { error?: string; ok?: string; values?: Record<string, string>; n?: number };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat meneruskan atau menjawab permintaan data.",
  ERR_NOT_FOUND: "Data ini tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Permintaan ini sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mengubah data.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  contact_is_patient: "Nomor ini milik pasien atau wali pasien. Catat permintaannya di Permintaan Data Pasien.",
  contact_cleared: "Data orang ini sudah dihapus.",
  contact_complaint: "Masih ada keluhan dari chat ini yang belum selesai. Tunda dulu, lalu hapus setelah selesai.",
  contact_processing: "Masih ada pesan nomor ini yang sedang masuk atau dikirim. Coba lagi beberapa menit lagi.",
  contact_held: "Petugas lain menunda permintaan orang yang sama. Buka permintaan yang ditunda itu dulu.",
  answered_meanwhile: "Petugas lain baru saja menjawab permintaan ini. Muat ulang halaman untuk melihat jawabannya.",
  already_decided: "Permintaan ini sudah dijawab. Muat ulang halaman.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const keep = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$") && k !== "key")) as Record<string, string>;
const wib = (v: string) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? new Date(`${v}:00+07:00`) : null);
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];

async function run<T>(p: ContactFormState, f: FormData, work: (db: Db, key: string) => Promise<T>): Promise<{ r: T } | { s: ContactFormState }> {
  const stay = (error: string, n = p.n ?? 0) => ({ s: { error, values: keep(f), n } });
  const key = str(f, "key");
  if (!UUID.test(key)) return stay("Tekan tombolnya sekali lagi.", (p.n ?? 0) + 1);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  try {
    return { r: await withTenantContext(await appPool(), rc.active.context, (db) => work(db, key)) };
  } catch (e) {
    if (e instanceof CommandError) return stay(COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, nAfter(p, e));
    if (e instanceof EncryptionUnavailableError) return stay("Kunci data klinik belum tersedia, jadi data belum dihapus. Hubungi tim dukungan.");
    console.error("privasi: contact request failed", { error: e instanceof Error ? e.name : "unknown" });
    return stay("Belum pasti tersimpan. Tekan lagi untuk memastikan.");
  }
}

export async function askContactAction(p: ContactFormState, f: FormData): Promise<ContactFormState> {
  const kind = str(f, "kind");
  const lead = str(f, "lead");
  const conversation = str(f, "conversation");
  const asked = wib(str(f, "asked_at"));
  const stay = (error: string): ContactFormState => ({ error, values: keep(f), n: p.n ?? 0 });
  if (kind !== "erase" && kind !== "question") return stay("Pilih yang diminta orang ini.");
  if (!asked || asked.getTime() > Date.now()) return stay("Isi kapan orangnya meminta. Waktunya tidak boleh di masa depan.");
  if (UUID.test(lead) === UUID.test(conversation)) return stay(COPY.ERR_NOT_FOUND);
  const out = await run(p, f, (db, key) => requestContactClearing(db, key, { kind, ...(lead ? { leadId: lead } : { conversationId: conversation }), askedAt: asked }));
  if ("s" in out) return out.s;
  revalidatePath(CONTACTS.href);
  return { ok: "Sudah diteruskan ke petugas pelindungan data. Jawabannya paling lambat 3×24 jam sejak diminta.", n: (p.n ?? 0) + 1 };
}

export async function decideContactAction(p: ContactFormState, f: FormData): Promise<ContactFormState> {
  const id = str(f, "id");
  const state = str(f, "state");
  const told = str(f, "told");
  const reason = str(f, `reason_${state}`);
  const method = str(f, "method");
  const stay = (error: string): ContactFormState => ({ error, values: keep(f), n: p.n ?? 0 });
  if (!UUID.test(id)) return stay(COPY.ERR_NOT_FOUND);
  if (!["cleared", "held", "declined", "answered"].includes(state)) return stay("Pilih jawabannya dulu.");
  if (state === "cleared" && !Object.hasOwn(METHOD, method)) return stay("Pilih cara memastikan nomor ini milik pemohon.");
  if (state === "cleared" && f.get("nothing_open") !== "on") return stay("Pastikan dulu tidak ada pembayaran, keluhan, atau sengketa yang belum selesai.");
  if ((state === "held" && !Object.hasOwn(HELD, reason)) || (state === "declined" && !Object.hasOwn(DECLINED, reason))) return stay("Pilih alasannya.");
  if (!Object.hasOwn(TOLD, told)) return stay("Pilih lewat apa orangnya sudah dikabari.");
  const d: ContactDecision = state === "cleared" ? { state, method, told, nothingOpen: true } : state === "answered" ? { state, told } : { state: state as "held" | "declined", reason, told };
  const out = await run(p, f, (db, key) => decideContact(db, key, id, d, str(f, "seen") || undefined));
  if ("s" in out) return out.s;
  for (const path of [CONTACTS.href, "/pesan", "/lead"]) revalidatePath(path);
  redirect(`${CONTACTS.href}/${id}?ok=${out.r}`);
}
