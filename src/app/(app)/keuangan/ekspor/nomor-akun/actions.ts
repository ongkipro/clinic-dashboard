"use server";
// Nomor Akun Akuntan (MF-9): owner and finance type the numbers their bookkeeper uses. Only what changed is written; the journal itself does not change.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { str, UUID } from "../../../../../lib/form";
import { SENT_BEFORE } from "../../../../../lib/refusal-text";
import { unsure } from "../../../../../lib/unsure";
import { ACCOUNT_NUMBER, setAccountNumbers } from "../../../../../modules/accounting/file/numbers";
import { STALE_CONTEXT, staleContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { nAfter } from "../../../kasir/retry";

export type NumbersState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const COPY: Record<string, string> = { ERR_FORBIDDEN: "Nomor akun diisi oleh Keuangan atau Owner.", ERR_NOT_FOUND: "Daftar akun sudah berubah. Muat ulang halaman.", ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE };

export async function saveNumbersAction(p: NumbersState, f: FormData): Promise<NumbersState> {
  const values = Object.fromEntries([...f.keys()].filter((k) => k.startsWith("no:")).map((k) => [k.slice(3), str(f, k)]));
  const stay = (error: string): NumbersState => ({ error, n: p.n ?? 0, values });
  const wrong = Object.values(values).filter((v) => v !== "" && !ACCOUNT_NUMBER.test(v));
  if (wrong.length > 0) return stay(`Nomor "${wrong[0].slice(0, 30)}" tidak bisa dipakai. Pakai angka, huruf, titik, atau tanda hubung, paling banyak 20.`);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  const key = str(f, "key");
  if (!UUID.test(key)) return stay("Muat ulang halaman, lalu simpan lagi.");
  try {
    const { changed } = await withTenantContext(await appPool(), rc.active.context, (db) => setAccountNumbers(db, key, Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v === "" ? null : v]))));
    revalidatePath("/keuangan/ekspor", "layout");
    return { ok: changed === 0 ? "Tidak ada nomor yang berubah." : `${changed} nomor akun disimpan.`, n: (p.n ?? 0) + 1 };
  } catch (e) {
    if (e instanceof CommandError) return { error: COPY[e.code] ?? "Nomor akun belum disimpan. Periksa lagi.", n: nAfter(p, e), values };
    return { error: unsure("nomor-akun", e), n: nAfter(p, e), values };
  }
}
