// Kartu Alat and Laporkan Alat Bermasalah (migration 0367): the card of a branch device (serial and permit number, purchase, warranty, technician), the reports of a
// device with a problem, and the repair that closes them. "Cannot be used" is the newest logbook entry of calibration or maintenance, as Janji Terdampak reads it: a
// report and a repair write such an entry. Reports and repairs: doctor, nurse, therapist, manager at the active branch; the card: the manager.
import type pg from "pg";
import type { Json } from "../../lib/command";
import { command, type DeviceResult, read, type Schedule } from "./safety";

export type DeviceCard = {
  id: string; branch_id: string; label: string; type: string; active: boolean; down: boolean; open: number; schedules: Schedule[];
  card: { serial_no: string | null; permit_no: string | null; bought_on: string | null; warranty_until: string | null; technician_name: string | null; technician_phone: string | null; version: number } | null;
};
export type DeviceList = { role: string; today: string; can_report: boolean; devices: DeviceCard[] };
export type DeviceReport = {
  id: string; usable: boolean; problem: string; reported_name: string; reported_as: string; reported_at: string; closed_at?: string; closed_name?: string; closed_as?: string; repaired_by?: string;
};
export type DeviceEntry = {
  id: string; kind: "calibration" | "maintenance"; performed_on: string; result: DeviceResult; performer_name: string; certificate_no?: string; note?: string; corrected: boolean;
  recorded_name: string; recorded_as: string;
};
export type DevicePage = { role: string; today: string; can_report: boolean; can_edit: boolean; branch_name: string; device: DeviceCard; reports: DeviceReport[]; entries: DeviceEntry[] };

export const deviceCards = (db: pg.ClientBase, branchId: string) => read<DeviceList>(db, `select device_cards_list($1) as r`, [branchId]);
export const deviceCard = (db: pg.ClientBase, deviceId: string) => read<DevicePage>(db, `select device_card_get($1) as r`, [deviceId]);

export async function reportDevice(db: pg.ClientBase, key: string, branchId: string, r: { deviceId: string; usable: boolean; problem: string }) {
  const p: Record<string, Json> = { device_id: r.deviceId, usable: r.usable, problem: r.problem };
  const out = await command<string>(db, "device_report_record", key, { branch_id: branchId, report: p }, `select device_report_record($1, $2, $3::jsonb) as r`, [key, branchId, JSON.stringify(p)]);
  return { reportId: out.result, replayed: out.replayed };
}
/** `seen`: the open reports the person had on the page; one that came in since refuses (reports_changed). */
export async function closeDeviceReports(db: pg.ClientBase, key: string, branchId: string, r: { deviceId: string; seen: string[]; repairedBy: string; adjusted: boolean; note?: string }) {
  const p: Record<string, Json> = { device_id: r.deviceId, seen: r.seen, repaired_by: r.repairedBy, adjusted: r.adjusted };
  if (r.note) p.note = r.note;
  const out = await command<string>(db, "device_report_close", key, { branch_id: branchId, repair: p }, `select device_report_close($1, $2, $3::jsonb) as r`, [key, branchId, JSON.stringify(p)]);
  return { entryId: out.result, replayed: out.replayed };
}
export type CardInput = { deviceId: string; version: number; serialNo?: string; permitNo?: string; boughtOn?: string; warrantyUntil?: string; technicianName?: string; technicianPhone?: string };
export async function saveDeviceCard(db: pg.ClientBase, key: string, branchId: string, c: CardInput) {
  const p: Record<string, Json> = { device_id: c.deviceId, version: c.version };
  for (const [k, v] of [["serial_no", c.serialNo], ["permit_no", c.permitNo], ["bought_on", c.boughtOn], ["warranty_until", c.warrantyUntil], ["technician_name", c.technicianName], ["technician_phone", c.technicianPhone]] as const) if (v) p[k] = v;
  const out = await command<string>(db, "device_card_save", key, { branch_id: branchId, card: p }, `select device_card_save($1, $2::jsonb) as r`, [branchId, JSON.stringify(p)]);
  return { cardId: out.result, replayed: out.replayed };
}

const days = (from: string, to: string) => Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
/** The warranty of a card, or null when no end date is known. "soon": within 30 days, as the reminder. */
export function warranty(d: Pick<DeviceCard, "card">, today: string): { until: string; state: "ended" | "soon" | "running"; days: number } | null {
  const until = d.card?.warranty_until;
  if (!until) return null;
  const n = days(today, until);
  return { until, days: n, state: n < 0 ? "ended" : n <= 30 ? "soon" : "running" };
}
/** Active devices without any active schedule of calibration or maintenance. */
export const unscheduled = (ds: DeviceCard[]) => ds.filter((d) => d.active && !d.schedules.some((s) => s.active));
/** The next due date over the active schedules of a device. */
export const nextDue = (d: DeviceCard) => d.schedules.filter((s) => s.active).sort((a, b) => a.next_due_on.localeCompare(b.next_due_on))[0] ?? null;
