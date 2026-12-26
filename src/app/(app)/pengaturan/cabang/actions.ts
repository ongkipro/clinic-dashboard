"use server";
// Cabang actions (UX-2, PR-2, T-036): add a branch, save each section (profile, hours, services), add or
// remove a closure, add or change a room or device and (de)activate it. Each refuses a form rendered in
// another context first (HYG-009 B2-1); the database decides authority per section and validation.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError, lockClinic } from "../../../../lib/command";
import { CLINIC_CLOSED } from "../../../../lib/refusal-text";
import { str, UUID } from "../../../../lib/form";
import { unsure } from "../../../../lib/unsure";
import {
  addClosure, closeBranch, createBranch, getBranch, type Interval, offeredServices, planClosing, removeClosure, reopenBranch, setCode, setDeviceActive, setHours, setRoomActive, setServices, updateProfile, upsertDevice, upsertRoom, weeklyHours,
} from "../../../../modules/org/branches/branches";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type Conflict, conflictsOf, type Scope } from "../../../../modules/scheduling/appointments/conflicts";
import { drawnProfile } from "./labels";
import { outsideHours } from "./outside-hours";

// `conflicts`: on appointment_conflict (Tambah Libur), the live appointments inside the closed hours (HYG-AUDIT-117); after a saved Jam
// Buka, those outside the new hours.
export type CabangState = { error?: string; ok?: string; values?: Record<string, string>; n?: number; conflicts?: Conflict[]; fields?: Record<string, string> };

const USED = "Kode sudah dipakai cabang lain.";
const COPY: Record<string, string> = {
  "code already used": USED,
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah bagian ini.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_NOT_FOUND: "Cabang atau data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data bentrok atau sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  changed_since: "Bagian ini baru saja diubah orang lain, jadi isian Anda belum disimpan. Muat ulang halaman untuk melihat isinya, lalu ubah lagi bila perlu.",
  hours_overlap: "Jam buka pada hari yang sama saling bertumpuk.",
  hours_range: "Jam tutup harus setelah jam buka.",
  hours_format: "Tulis jam seperti 09.00.",
  closure_date: "Tanggal libur tidak boleh sebelum hari ini (zona waktu cabang).",
  closure_overlap: "Sudah ada libur yang bertumpuk pada tanggal itu.",
  appointment_conflict: "Masih ada janji temu pada waktu libur ini. Pindahkan atau batalkan dulu di Jadwal.",
  closure_past: "Libur yang sudah lewat tidak dapat dihapus.",
  branch_closures_range_check: "Isi jam mulai dan selesai, atau kosongkan keduanya untuk libur sehari penuh.",
  branch_closures_reason_check: "Tulis alasan libur (minimal 3 huruf).",
  branches_whatsapp_check: "Tulis nomor WhatsApp dengan awalan +62. Contoh: +6281234567890.",
  branches_map_url_check: "Tautan peta harus diawali https://",
  branches_nib_check: "NIB harus 13 digit.",
  branches_publish_check: "Akhir tayang harus setelah awal tayang.",
  responsible_staff: "Penanggung jawab harus staf aktif dengan peran Penanggung Jawab Klinik di cabang ini.",
  services_only: "Pilih layanan yang sudah aktif di katalog.",
  rooms_name_check: "Isi nama ruang, 2–80 huruf.",
  branch_devices_label_check: "Isi nama alat, 2–80 huruf.",
  room_name_used: "Nama ruang sudah dipakai di cabang ini.",
  device_label_used: "Nama alat sudah dipakai di cabang ini.",
  name: "Nama cabang 2–120 huruf.",
  code: "Isi kode, 2 sampai 16 huruf atau angka.",
  code_in_use: "Kode ini sudah dipakai di tagihan, struk atau situs, jadi tidak bisa diubah.",
  last_day: "Pilih hari terakhir dari hari ini sampai 2 tahun ke depan.",
  last_branch: "Ini satu-satunya cabang yang masih buka, jadi tidak bisa ditutup.",
  work_left: "Cabang belum bisa ditutup karena masih ada yang harus diselesaikan. Lihat daftar di bagian ini.",
  already_closed: "Cabang ini sudah ditutup. Muat ulang halaman.",
};
const keep = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$"))) as Record<string, string>;
const done = (prev: CabangState, s: CabangState): CabangState => ({ ...s, n: (prev.n ?? 0) + 1 });

// Two people at once: a section is saved whole, so the second save would take the first one's change away without a word. `seen` is the section
// as this form was drawn; when it reads otherwise now, the save is refused, unless it changes nothing (the same sending a second time).
async function unchanged(db: Db, f: FormData, read: () => Promise<string>, work: () => Promise<unknown>) {
  const seen = str(f, "seen");
  if (seen) await lockClinic(db);
  const before = seen && await read();
  await work();
  if (before !== seen && before !== await read()) throw Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "changed_since" });
}

async function run(prev: CabangState, f: FormData, branchId: string, work: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0]) => Promise<unknown>, ok: string, scope?: Scope): Promise<CabangState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return done(prev, { error: COPY.ERR_FORBIDDEN, values: keep(f) });
  if (staleContext(f, rc.active.context)) return done(prev, { error: STALE_CONTEXT, values: keep(f) });
  try {
    await withTenantContext(await appPool(), rc.active.context, work);
  } catch (e) {
    if (e instanceof CommandError) {
      const r = (e as { reason?: string }).reason ?? "";
      // a second, read-only transaction (the refused one rolled back); a failed read leaves the list empty; Tetap Tutup then
      // comes back with the list, because it closes only over appointments this person was shown
      const conflicts = r === "appointment_conflict" && scope
        ? await withTenantContext(await appPool(), rc.active.context, (db) => conflictsOf(db, scope)).catch(() => [])
        : undefined;
      return done(prev, { error: COPY[r] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, values: keep(f), ...(conflicts ? { conflicts } : {}) });
    }
    return done(prev, { error: unsure("cabang save", e), values: keep(f) });
  }
  revalidatePath("/pengaturan/cabang");
  if (branchId) revalidatePath(`/pengaturan/cabang/${branchId}`);
  return done(prev, { ok });
}

export async function createBranchAction(prev: CabangState, f: FormData): Promise<CabangState> {
  // the rules of branch_create, said at their field
  const code = str(f, "code").toUpperCase();
  const fields = { ...(CODE.test(code) ? {} : { code: COPY.code }), ...(str(f, "name").length >= 2 && str(f, "name").length <= 120 ? {} : { name: COPY.name }) };
  if (Object.keys(fields).length > 0) return done(prev, { error: Object.values(fields)[0], fields, values: keep(f) });
  let id = "";
  const s = await run(prev, f, "", async (db) => { id = await createBranch(db, { code: str(f, "code"), name: str(f, "name"), timezone: str(f, "timezone") }); }, "Cabang ditambahkan.");
  if (s.ok && id) redirect(`/pengaturan/cabang/${id}`);
  return taken(s, code);
}

const CODE = /^[A-Z0-9][A-Z0-9-]{1,15}$/;
const taken = (s: CabangState, code: string): CabangState => {
  const error = `Kode ${code} sudah dipakai cabang lain.`;
  return s.error === USED ? { ...s, error, fields: { code: error } } : s;
};

export async function codeAction(prev: CabangState, f: FormData): Promise<CabangState> {
  const branchId = str(f, "branch");
  const code = str(f, "code").toUpperCase();
  if (!UUID.test(branchId)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (!CODE.test(code)) return done(prev, { error: COPY.code, fields: { code: COPY.code }, values: keep(f) });
  return taken(await run(prev, f, branchId, (db) => setCode(db, branchId, code), "Kode cabang diubah."), code);
}

// Tutup Cabang (0588): the last day, closing, and undoing either. `step` says which.
export async function closingAction(prev: CabangState, f: FormData): Promise<CabangState> {
  const branchId = str(f, "branch");
  const step = str(f, "step");
  const last = str(f, "last");
  if (!UUID.test(branchId)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (step === "plan") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(last)) return done(prev, { error: "Pilih hari terakhir buka.", values: keep(f) });
    return run(prev, f, branchId, (db) => planClosing(db, branchId, last), "Hari terakhir tersimpan. Janji temu baru sesudah tanggal itu tidak bisa dibuat.");
  }
  if (step === "keep") return run(prev, f, branchId, (db) => planClosing(db, branchId, null), "Rencana tutup dibatalkan. Cabang tetap buka.");
  if (step === "close") return run(prev, f, branchId, (db) => closeBranch(db, branchId), "Cabang ditutup.");
  if (step === "reopen") return run(prev, f, branchId, (db) => reopenBranch(db, branchId), "Cabang dibuka lagi. Isi lagi tanggal tayang bila halamannya mau tampil di situs.");
  return done(prev, { error: COPY.ERR_INVALID_INPUT });
}

export async function profileAction(prev: CabangState, f: FormData): Promise<CabangState> {
  const branchId = str(f, "branch");
  if (!UUID.test(branchId)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  const section = str(f, "section");
  // Only the fields of the posted section are sent; the others keep their value.
  const pick: Record<string, string[]> = {
    identitas: ["name", "timezone", "address"], kontak: ["whatsapp_number"], lokasi: ["map_url"],
    situs: ["publish_from", "publish_until"], izin: ["licence_number", "nib", "facility_code", "satusehat_org_id", "responsible_staff_id"],
  };
  if (!pick[section]) return done(prev, { error: COPY.ERR_INVALID_INPUT });
  if (section === "situs" && ["publish_from", "publish_until"].some((k) => str(f, k) && !/^\d{4}-\d{2}-\d{2}$/.test(str(f, k)))) {
    return done(prev, { error: "Pilih tanggal tayang.", values: keep(f) });
  }
  if (section === "izin") {
    // the checks of branches (0058), said per field
    const wrong = str(f, "nib") && !/^\d{13}$/.test(str(f, "nib")) ? "NIB terdiri dari 13 digit."
      : str(f, "licence_number").length > 100 ? "Nomor izin paling panjang 100 huruf." : str(f, "facility_code").length > 50 ? "Kode fasyankes paling panjang 50 huruf." : null;
    if (wrong) return done(prev, { error: wrong, values: keep(f) });
  }
  const fields: Record<string, string> = {};
  for (const k of pick[section]) {
    const v = str(f, k);
    // Publish window dates are local dates in the branch timezone: 00:00 there (converted in SQL).
    fields[k] = v;
  }
  return run(prev, f, branchId, async (db) => {
    if (section === "situs") {
      const tz = (await db.query(`select timezone from branches where id = $1`, [branchId])).rows[0]?.timezone as string | undefined;
      for (const k of ["publish_from", "publish_until"]) {
        if (fields[k] && /^\d{4}-\d{2}-\d{2}$/.test(fields[k]) && tz) {
          fields[k] = (await db.query(`select ($1::date::timestamp at time zone $2)::text as t`, [fields[k], tz])).rows[0].t;
        }
      }
    }
    await unchanged(db, f, async () => drawnProfile(await getBranch(db, branchId) ?? {}, section), () => updateProfile(db, branchId, fields));
  }, "Tersimpan.");
}

// Weekly hours: seven day rows with up to two intervals each (h_<weekday>_<n>_open / _close), empty = closed.
export async function hoursAction(prev: CabangState, f: FormData): Promise<CabangState> {
  const branchId = str(f, "branch");
  if (!UUID.test(branchId)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  const weekly: Interval[] = [];
  for (let d = 0; d < 7; d++) {
    for (let i = 0; i < 2; i++) {
      const o = str(f, `h_${d}_${i}_open`);
      const c = str(f, `h_${d}_${i}_close`);
      if (!o && !c) continue;
      weekly.push({ weekday: d, opens: o, closes: c });
    }
  }
  const s = await run(prev, f, branchId, (db) => unchanged(db, f, async () => JSON.stringify(await weeklyHours(db, branchId)), () => setHours(db, branchId, weekly)), "Jam buka tersimpan.");
  if (!s.ok) return s;
  // Shorter hours are saved over live appointments; the answer names the ones they leave outside, as a closure does.
  const rc = await requestContext();
  if (rc.kind === "redirect" || rc.kind === "blocked") return s;
  const out = await withTenantContext(await appPool(), rc.active.context, (db) => outsideHours(db, branchId, weekly)).catch(() => null);
  if (!out) return { ...s, ok: "Jam buka tersimpan. Janji temu di luar jam buka belum bisa diperiksa, lihat di Jadwal." };
  if (out.total === 0) return s;
  return { ...s, conflicts: out.first,
    ok: `Jam buka tersimpan. Ada ${out.total} janji temu dalam 60 hari ke depan di luar jam buka ini. Janji itu tidak ikut berubah dan pasien tidak diberi tahu. Pindahkan atau batalkan satu per satu di Jadwal.` };
}

export async function addClosureAction(prev: CabangState, f: FormData): Promise<CabangState> {
  const branchId = str(f, "branch");
  if (!UUID.test(branchId)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str(f, "date"))) return done(prev, { error: "Pilih tanggal libur.", values: keep(f) });
  // 24:00 (until midnight) only as the end, as the form's picker offers it
  const t = (k: string) => (/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(str(f, k)) || (k === "until" && str(f, k) === "24:00") ? str(f, k) : str(f, k) ? "bad" : null);
  if (t("from") === "bad" || t("until") === "bad") return done(prev, { error: COPY.hours_format, values: keep(f) });
  // tetap=1: the person confirmed the closure over the appointments listed to them (an emergency closure).
  const over = str(f, "tetap") === "1";
  const date = str(f, "date");
  const scope = { branch: branchId, from: date, to: date, closed: { from: t("from"), until: t("until") } };
  const shown = str(f, "shown").split(",");
  return run(prev, f, branchId, async (db) => {
    await addClosure(db, branchId, { date, from: t("from"), until: t("until"), reason: str(f, "reason"), overAppointments: over });
    // booked since the list was drawn: the closure is undone and the new list is shown first
    if (over && (await conflictsOf(db, scope)).some((c) => !shown.includes(c.id))) throw Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "appointment_conflict" });
  },
    over ? "Libur ditambahkan. Janji temu pada waktu itu belum berubah; pindahkan atau batalkan di Jadwal." : "Libur ditambahkan.",
    scope);
}

export async function removeClosureAction(prev: CabangState, f: FormData): Promise<CabangState> {
  const branchId = str(f, "branch");
  const id = str(f, "id");
  if (!UUID.test(branchId) || !UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  return run(prev, f, branchId, (db) => removeClosure(db, id), "Libur dihapus.");
}

export async function roomAction(prev: CabangState, f: FormData): Promise<CabangState> {
  const branchId = str(f, "branch");
  const id = str(f, "id");
  if (!UUID.test(branchId) || (id && !UUID.test(id))) return done(prev, { error: COPY.ERR_NOT_FOUND });
  return run(prev, f, branchId, (db) => upsertRoom(db, branchId, { id: id || null, name: str(f, "name"), kind: str(f, "kind"), satusehatLocationId: str(f, "satusehat") || null }),
    id ? "Ruang diperbarui." : "Ruang ditambahkan.");
}

export async function deviceAction(prev: CabangState, f: FormData): Promise<CabangState> {
  const branchId = str(f, "branch");
  const id = str(f, "id");
  if (!UUID.test(branchId) || (id && !UUID.test(id))) return done(prev, { error: COPY.ERR_NOT_FOUND });
  return run(prev, f, branchId, (db) => upsertDevice(db, branchId, { id: id || null, type: str(f, "type"), label: str(f, "label") }), id ? "Alat diperbarui." : "Alat ditambahkan.");
}

export async function activeAction(prev: CabangState, f: FormData): Promise<CabangState> {
  const branchId = str(f, "branch");
  const id = str(f, "id");
  const what = str(f, "what");
  const active = str(f, "active") === "1";
  if (!UUID.test(branchId) || !UUID.test(id) || !["room", "device"].includes(what)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  return run(prev, f, branchId, (db) => (what === "room" ? setRoomActive(db, id, active) : setDeviceActive(db, id, active)), active ? "Diaktifkan." : "Dinonaktifkan.");
}

export async function servicesAction(prev: CabangState, f: FormData): Promise<CabangState> {
  const branchId = str(f, "branch");
  if (!UUID.test(branchId)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  const items = f.getAll("item").filter((x): x is string => typeof x === "string" && UUID.test(x));
  const s = await run(prev, f, branchId, (db) => unchanged(db, f, async () => JSON.stringify(await offeredServices(db, branchId)), () => setServices(db, branchId, items)), "Layanan tersedia tersimpan.");
  return s.error ? { ...s, values: { item: items.join(",") } } : s; // every ticked box, not only the last one
}
