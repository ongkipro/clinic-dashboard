// The rules of Data pasien baru, one for the form in the browser and for the server: every wrong field in one answer, in the order of the form. The browser asks
// them before it sends, so a typed NIK stays where it is; the server asks them again and never sends the NIK back. Pure.
import { refusedFields } from "../../../../lib/form";
import { type IdentityType, normaliseIdentity, normalisePhone } from "../../../../modules/patients/normalise";

export const TYPES: readonly IdentityType[] = ["nik", "passport", "kitas", "newborn_via_guardian"];
export type Refused = { error: string; fields: Record<string, string> };

/** `sealed`: the number was accepted before and is not typed again. `guardian`: this patient has to have one. `branch`: the form has to name one. */
export function faults(get: (name: string) => string, o: { sealed?: boolean; guardian?: boolean; branch?: boolean } = {}): Refused | null {
  const type = get("identity_type") as IdentityType, known = TYPES.includes(type);
  const checks: [string, boolean, string][] = [
    ["branch_id", Boolean(o.branch) && get("branch_id") === "", "Pilih cabang pendaftaran."],
    ["full_name", get("full_name").length < 2 || get("full_name").length > 120, "Isi nama lengkap."],
    ["birth_date", !/^\d{4}-\d{2}-\d{2}$/.test(get("birth_date")), "Isi tanggal lahir."],
    ["sex", !["female", "male"].includes(get("sex")), "Pilih jenis kelamin."],
    ["phone", !normalisePhone(get("phone")), "Nomor HP belum benar. Contoh: 081234567890."],
    ["identity_type", !known, "Pilih jenis identitas."],
    ["identity_number", known && !o.sealed && type !== "newborn_via_guardian" && !normaliseIdentity(type, get("identity_number")), type === "nik" ? "NIK terdiri dari 16 angka. Periksa lagi." : "Nomor identitas belum benar."],
    ["no_identity_reason", known && type !== "nik" && get("no_identity_reason").length < 3, "Tulis alasan tanpa NIK."],
    ["g_name", (Boolean(o.guardian) || type === "newborn_via_guardian") && get("g_name") === "", "Isi nama wali."],
    ["g_phone", get("g_phone") !== "" && !normalisePhone(get("g_phone")), "Nomor HP wali belum benar. Contoh: 081234567890."],
    ["religion", get("religion") === "", "Pilih agama."],
    ["occupation", get("occupation").length < 2 || get("occupation").length > 80, "Isi pekerjaan."],
    ["education", get("education") === "", "Pilih pendidikan."],
    ["marital_status", get("marital_status") === "", "Pilih status perkawinan."],
  ];
  return refusedFields(Object.fromEntries(checks.map(([name, bad, text]) => [name, bad && text])));
}
