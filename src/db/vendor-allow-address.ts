// `pnpm vendor:allow-address` (HYG-012 / GAP-27, DEC-042 (1), DEC-141): the emergency way back into the vendor console while
// IP enforcement is on and a platform owner's address is not listed. Run in the server terminal with DATABASE_URL set to the
// migration (owner) role:
//
//   pnpm vendor:allow-address 203.0.113.7/32 --operator "Rani Pemilik Platform" --reason "IP kantor berubah, konsol terkunci" [--label "Kantor baru"]
//
// --operator names the person (2–80 characters) and is required: in the image the OS user is always `node`, so it alone does not
// say who unlocked the console. Both are logged. An IPv4-mapped IPv6 range (::ffff:a.b.c.d) is stored as its IPv4 range.
// One range per run (a bare address is /32 or /128), no wider than /16 (IPv4) or /32 (IPv6): 0.0.0.0/0 and ::/0 are refused.
// Refused while enforcement is off (add ranges from Konsol Vendor › Profil Vendor then). The same range again is a logged no-op.
// It never removes a range and never switches enforcement. vendor_allow_address (0179) decides and logs every outcome in
// vendor_actions (service:terminal, the range) with the OS user, database role and reason in vendor_action_notes; only the owner
// role can execute it. Like migrate.ts, Node runs this file with type stripping (no build).
import { userInfo } from "node:os";
import { parseArgs } from "node:util";
import pg from "pg";
import { resolveDatabaseUrl } from "./migrate.ts";

export type AllowResult = { ok: boolean; reason: string; cidr: string | null };

export const MESSAGES: Record<string, string> = {
  added: "Rentang ditambahkan ke daftar alamat konsol vendor. Masuk lagi di /vendor/masuk.",
  already_present: "Rentang ini sudah ada di daftar; tidak ada yang berubah (dicatat).",
  invalid_input: "Isian tidak valid: CIDR (contoh 203.0.113.7/32), nama operator 2–80 karakter, alasan 10–500 karakter, label 2–80 karakter, user terminal yang valid.",
  range_too_wide: "Rentang terlalu luas: paling luas /16 (IPv4) atau /32 (IPv6). 0.0.0.0/0 dan ::/0 tidak pernah diterima.",
  enforcement_off: "Pembatasan alamat konsol sedang mati: semua alamat sudah bisa masuk. Tambahkan rentang dari Konsol Pengelola › Profil Perusahaan.",
};

export function osUser(): string {
  try {
    return userInfo().username;
  } catch {
    return process.env.USER ?? "";
  }
}

export async function allowAddress(databaseUrl: string, input: { cidr: string; operator: string; reason: string; label?: string; osUser: string }): Promise<AllowResult> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return (await client.query<{ r: AllowResult }>(`select public.vendor_allow_address($1, $2, $3, $4, $5) as r`,
      [input.cidr, input.label ?? "Darurat terminal", input.osUser, input.operator, input.reason])).rows[0].r;
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    options: { operator: { type: "string" }, reason: { type: "string" }, label: { type: "string" } },
    allowPositionals: true,
    strict: true,
  });
  if (positionals.length !== 1 || !values.reason || !values.operator) {
    console.error('Pakai: pnpm vendor:allow-address <ip/cidr> --operator "<nama Anda>" --reason "<alasan 10–500 karakter>" [--label "<label>"]');
    process.exit(2);
  }
  try {
    const r = await allowAddress(resolveDatabaseUrl(process.env), { cidr: positionals[0], operator: values.operator, reason: values.reason, label: values.label, osUser: osUser() });
    console[r.ok ? "log" : "error"](`${MESSAGES[r.reason] ?? MESSAGES.invalid_input}${r.cidr ? ` (${r.cidr})` : ""}`);
    process.exit(r.ok ? 0 : 1);
  } catch (e) {
    // 42501: not the owner role (clinic_app / clinic_vendor cannot execute vendor_allow_address).
    console.error((e as { code?: string }).code === "42501"
      ? "Ditolak: jalankan dengan DATABASE_URL peran migrasi (owner) di terminal server."
      : "Gagal. Periksa DATABASE_URL dan log server.");
    process.exit(1);
  }
}
