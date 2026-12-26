"use server";
// Tambah Mesin, Ubah and the switch of a machine (MF-7). The database decides who keeps which: owner and finance all of them, a manager those of the own branch.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { addMachine, type MachineTerms, setMachine } from "../../../../modules/cashier/machines/machines";
import type { MachineKind } from "../../../../modules/cashier/machines/model";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { nAfter } from "../../kasir/retry";

export type MesinState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const REASON: Record<string, string> = {
  machine_exists: "Nama ini sudah dipakai di cabang itu. Pakai nama lain, atau nyalakan lagi yang lama.",
  "provider not found": "Penyedia ini belum dipakai klinik. Muat ulang halaman.",
  "branch not found": "Pilih cabang tempat mesinnya.",
};
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak bisa mengubah ini.", ERR_NOT_FOUND: "Mesin tidak ditemukan. Muat ulang halaman.", ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.", ERR_TENANT_SUSPENDED: CLINIC_CLOSED, ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const keep = (f: FormData) => Object.fromEntries(["kind", "branch", "name", "bank", "days", "fee", "provider"].map((k) => [k, str(f, k)]));
// Refused before the database: the key may be the one of an unclear sending, so n stays; only a malformed key draws a new one (HYG-AUDIT-96).
const no = (p: MesinState, f: FormData, error: string): MesinState => ({ error, n: p.n ?? 0, values: keep(f) });

async function run(p: MesinState, f: FormData, fn: (db: Db) => Promise<unknown>, ok: string): Promise<MesinState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n: p.n ?? 0 };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n: p.n ?? 0, values: keep(f) };
  try {
    await withTenantContext(await appPool(), rc.active.context, fn);
  } catch (e) {
    if (!(e instanceof CommandError)) return { error: unsure("mesin", e), n: p.n ?? 0, values: keep(f) };
    return { error: REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_INVALID_INPUT, n: nAfter(p, e), values: keep(f) };
  }
  for (const path of ["/keuangan/mesin", "/kasir", "/piutang", "/keuangan/mutasi"]) revalidatePath(path, "layout");
  return { ok, n: (p.n ?? 0) + 1 };
}
/** Usual days and fee; both may stay empty. "0,7" and "0.7" are the same percent. */
function terms(f: FormData): MachineTerms | string {
  const days = str(f, "days"), fee = str(f, "fee").replace("%", "").trim().replace(",", ".");
  if (days !== "" && (!/^\d{1,2}$/.test(days) || Number(days) > 90)) return "Hari cair 0 sampai 90 hari.";
  if (fee !== "" && (!/^\d{1,2}(\.\d{1,2})?$/.test(fee) || Number(fee) > 50)) return "Potongan 0 sampai 50 persen, paling banyak dua angka di belakang koma.";
  return { usualDays: days === "" ? null : Number(days), feePercent: fee === "" ? null : Number(fee) };
}

export async function addMachineAction(p: MesinState, f: FormData): Promise<MesinState> {
  const key = str(f, "key"), provider = /^(paylater|voucher):(.+)$/.exec(str(f, "provider"));
  const kind = (provider?.[1] ?? str(f, "kind")) as MachineKind;
  const name = (provider?.[2] ?? str(f, "name")).replace(/\s+/g, " "), bank = str(f, "bank").replace(/\s+/g, " ");
  if (!UUID.test(key)) return { ...no(p, f, COPY.ERR_INVALID_INPUT), n: (p.n ?? 0) + 1 };
  if (!provider && kind !== "edc" && kind !== "qris") return no(p, f, f.has("provider") ? "Pilih penyedianya." : "Pilih mesin EDC atau QRIS.");
  if (!provider && !UUID.test(str(f, "branch"))) return no(p, f, REASON["branch not found"]);
  if (name.length < 2 || name.length > 40) return no(p, f, "Nama 2 sampai 40 huruf atau angka.");
  if (bank !== "" && (bank.length < 2 || bank.length > 40)) return no(p, f, "Bank 2 sampai 40 huruf.");
  const t = terms(f);
  if (typeof t === "string") return no(p, f, t);
  return run(p, f, (db) => addMachine(db, key, { kind, branchId: provider ? null : str(f, "branch"), name, bank: provider ? null : bank || null, ...t }),
    provider ? `${name} disimpan. Uang yang terlambat cair sekarang ditandai di Mutasi Pembayaran.` : `${name} disimpan. Kasir sekarang bisa memilihnya saat menerima pembayaran.`);
}
export async function setMachineAction(p: MesinState, f: FormData): Promise<MesinState> {
  const id = str(f, "machine"), t = terms(f);
  if (!UUID.test(id)) return no(p, f, COPY.ERR_NOT_FOUND);
  if (typeof t === "string") return no(p, f, t);
  return run(p, f, (db) => setMachine(db, id, t), "Perubahan disimpan.");
}
export async function switchMachineAction(p: MesinState, f: FormData): Promise<MesinState> {
  const id = str(f, "machine"), on = str(f, "on") === "1";
  if (!UUID.test(id)) return no(p, f, COPY.ERR_NOT_FOUND);
  return run(p, f, (db) => setMachine(db, id, { active: on }), on ? "Dinyalakan. Kasir bisa memilihnya lagi." : "Dimatikan. Kasir tidak bisa memilihnya lagi, catatan lamanya tetap ada.");
}
