"use server";
// Sambungan API: make and withdraw an access key (drizzle/0431). Making one needs the authenticator code, because the key speaks for the clinic; withdrawing
// never does, so a leaked key can be stopped at once. The secret goes back to the browser once: it is in no table, no log and no stored command result.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type pg from "pg";
import { verifyStepUp } from "../../../../auth/server";
import { withTenantContext } from "../../../../db/rls/context";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { CommandError, runCommand } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import type { ActingContext } from "../../../../modules/org/identity";
import { makeKey, newSecret, withdrawKey } from "../../../../modules/public-api/keys";
import { type KeyKind, originOf, SCOPES } from "../../../../modules/public-api/labels";
import { roomProof } from "../../ruang/step-up";

// n: a known answer moves it and the form draws a new key; an unknown outcome keeps both (HYG-AUDIT-22).
export type KeyState = { error?: string; ok?: string; secret?: string; n?: number };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner dan Admin Pusat yang bisa mengatur kunci akses.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_NOT_FOUND: "Kunci ini tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian. Masa berlaku paling lama satu tahun.",
  ERR_LIMIT_REACHED: "Klinik sudah punya lima kunci aktif. Cabut dulu yang tidak dipakai.",
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  api_off: "Sambungan API belum dibuka untuk klinik ini. Hubungi KlinikMu.",
  human_check: "Alamat ini belum disiapkan untuk membuat janji. Minta KlinikMu menyiapkan pemeriksaan pengunjungnya dulu.",
  totp: "Isi 6 angka terbaru dari aplikasi autentikator.",
};
const SENT = /^(ERR_[A-Z_]+)(?:: (\w+))?/;

async function gate(f: FormData): Promise<{ c: ActingContext } | { error: string }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN };
  const c = rc.active.context;
  if (staleContext(f, c)) return { error: STALE_CONTEXT };
  return c.actingRole === "owner" || c.actingRole === "admin_pusat" ? { c } : { error: COPY.ERR_FORBIDDEN };
}

export async function makeKeyAction(prev: KeyState, f: FormData): Promise<KeyState> {
  const n = (prev.n ?? 0) + 1, stay = (error: string): KeyState => ({ error, n: prev.n });
  const g = await gate(f);
  if (!("c" in g)) return stay(g.error);
  const kind = str(f, "kind") as KeyKind, name = str(f, "name"), until = str(f, "until"), key = str(f, "key");
  const chosen = f.getAll("scope"), scopes = SCOPES.filter((s) => chosen.includes(s));
  const lines = String(f.get("origins") ?? "").split(/[\s,]+/).filter(Boolean), origins = lines.map(originOf);
  if (!UUID.test(key)) return stay("Formulir kedaluwarsa. Muat ulang halaman lalu coba lagi.");
  if (kind !== "browser" && kind !== "server") return stay("Pilih tempat kunci dipakai.");
  if (name.length < 3 || name.length > 60) return stay("Tulis nama kunci, 3 sampai 60 huruf.");
  if (scopes.length === 0) return stay("Pilih paling sedikit satu izin.");
  if (kind === "browser" && scopes.includes("bookings:write")) return stay("Membuat janji hanya bisa dengan kunci server.");
  if (lines.length === 0 || lines.length > 5) return stay("Tulis satu sampai lima alamat situs.");
  if (origins.includes(null)) return stay(`Alamat ${lines[origins.indexOf(null)].slice(0, 80)} tidak bisa dipakai. Contoh: https://www.klinikanda.co.id`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return stay("Pilih tanggal berakhir.");
  const proof = await roomProof(str(f, "totp_code"), true);
  if (!proof) return stay(COPY.totp);
  const secret = newSecret(kind), list = [...new Set(origins as string[])];
  try {
    const r = await withTenantContext(await appPool(), g.c, async (db) => {
      if (!(await verifyStepUp(db, proof))) throw new CommandError("ERR_FORBIDDEN", "totp");
      const out = await runCommand(db, { command: "public_api_key_make", key, body: { kind, name, scopes, origins: list, until } }, () =>
        makeKey(db as pg.PoolClient, { kind, name, scopes, origins: list, until }, secret).then((id) => ({ id })));
      if (!out.ok) throw out.error;
      return out;
    });
    revalidatePath("/situs/sambungan-api");
    // The answer to the first press was lost: the key stands, but nobody can show it again.
    if (r.replayed) return { error: "Kunci ini sudah dibuat, tetapi hanya tampil sekali. Cabut kunci itu, lalu buat yang baru.", n };
    return { ok: "Kunci dibuat. Salin sekarang, karena tidak bisa ditampilkan lagi.", secret, n };
  } catch (e) {
    const [, code, why] = SENT.exec(e instanceof Error ? e.message : "") ?? [];
    const reason = (e instanceof CommandError && e.reason) || why, said = COPY[reason] ?? COPY[code];
    // Neither tells whether an earlier press with this form's key made the key, so the form keeps it and the next press finds that one.
    if (said) return reason === "totp" || code === "ERR_IDEMPOTENCY_CONFLICT" ? stay(said) : { error: said, n };
    if ((e as { code?: string }).code === "23514") return { error: COPY.ERR_INVALID_INPUT, n };
    return stay(unsure("situs/sambungan-api", e, "Belum pasti dibuat. Muat ulang halaman, lalu cabut kunci yang tidak sempat Anda salin."));
  }
}

export async function withdrawKeyAction(prev: KeyState, f: FormData): Promise<KeyState> {
  const n = (prev.n ?? 0) + 1, id = str(f, "id");
  const g = await gate(f);
  if (!("c" in g)) return { error: g.error, n };
  if (!UUID.test(id)) return { error: COPY.ERR_NOT_FOUND, n };
  try {
    await withTenantContext(await appPool(), g.c, (db) => withdrawKey(db, id)); // a second press finds it withdrawn and changes nothing
  } catch (e) {
    const code = SENT.exec(e instanceof Error ? e.message : "")?.[1];
    return { error: (code && COPY[code]) ?? unsure("situs/sambungan-api", e, "Belum pasti dicabut. Muat ulang halaman untuk melihat keadaannya."), n };
  }
  revalidatePath("/situs/sambungan-api");
  return { ok: "Kunci dicabut.", n };
}
