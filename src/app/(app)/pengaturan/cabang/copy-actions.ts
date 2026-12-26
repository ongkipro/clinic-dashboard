"use server";
// Salin dari cabang (PF-7): the rendered context first, then the form's key, kept until an answer is known; the database decides authority and what is new.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { type Copied, copyBranch, COPY_PART_IDS, type CopyPart } from "../../../../modules/org/branches/copy";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";
import { COPY_PARTS } from "./labels";

export type CopyState = { error?: string; ok?: string; n?: number };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Cabang diisi oleh Owner atau Admin Pusat. Harga cabang hanya disalin oleh Owner.",
  ERR_NOT_FOUND: "Cabang tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data cabang baru saja berubah. Muat ulang halaman, lalu salin lagi.",
  ERR_INVALID_INPUT: "Centang paling sedikit satu bagian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const stay = (p: CopyState, error: string): CopyState => ({ error, n: p.n ?? 0 });
const said = (c: Copied) => {
  const parts = COPY_PARTS.flatMap((p) => (c[p.id] ? [`${p.label.toLowerCase()} (${p.count(c[p.id]!)})`] : []));
  return parts.length ? `Disalin: ${new Intl.ListFormat("id-ID").format(parts)}. Periksa tiap bagian, lalu lengkapi data izin dan staf cabang ini.` : "Tidak ada yang baru untuk disalin.";
};

export async function copyBranchAction(p: CopyState, f: FormData): Promise<CopyState> {
  const key = str(f, "key"), to = str(f, "branch"), from = str(f, "from"), parts = f.getAll("part").map(String);
  if (!UUID.test(key)) return { error: "Muat ulang halaman, lalu coba lagi.", n: (p.n ?? 0) + 1 };
  if (!UUID.test(to) || !UUID.test(from)) return stay(p, COPY.ERR_NOT_FOUND);
  if (parts.length === 0 || !parts.every((x) => (COPY_PART_IDS as readonly string[]).includes(x))) return stay(p, COPY.ERR_INVALID_INPUT);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  let done: Copied;
  try {
    done = (await withTenantContext(await appPool(), rc.active.context, (db) => copyBranch(db, key, { to, from, parts: parts as CopyPart[] }))).result;
  } catch (e) {
    const error = e instanceof GoLiveBlockedError ? "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu."
      : e instanceof CommandError ? COPY[e.code] ?? COPY.ERR_FORBIDDEN : unsure("cabang salin", e);
    return { error, n: nAfter(p, e) };
  }
  revalidatePath("/pengaturan/cabang");
  revalidatePath(`/pengaturan/cabang/${to}`);
  return { ok: said(done), n: (p.n ?? 0) + 1 };
}
