// Sessions left and expiry of a patient's packages for the doctor, the BC, the nurse and the therapist (PLAN.md rank 8, RULES-BUILD P24 / ACCESS-05;
// package_sessions_left, 0214; spec 19 §2.1, §2.5). Nurse and therapist: patients on an open visit of their branch only.
// The clinical counterpart of patientPackages (packages.ts), which carries prices and paid shares and is for the money readers: this answer
// has no rupiah, no paid or locked share and no invoice. The database decides the role, the branch and which patients the caller may see.
import type pg from "pg";
import { CommandError } from "../../lib/command";
import { call } from "./packages";

// `status`: ready = the next session is inside what is paid and the package is valid; ask_cashier = the cashier has to look first.
// `left`: sessions not used and not yet set aside for a visit ("Sisa sesi" in Kasir); `reserved`: set aside for a visit.
export type PackageLeft = { id: string; name: string; left: number; reserved: number; valid_until: string; expired: boolean; shared: boolean; status: "ready" | "ask_cashier" };
// Patient id -> active packages with sessions. A patient without one, or not visible to the caller, has no entry.
export type SessionsLeft = Map<string, PackageLeft[]>;

const BATCH = 200;
export async function sessionsLeft(db: pg.ClientBase, patientIds: string[]): Promise<SessionsLeft> {
  const ids = [...new Set(patientIds)];
  const out: SessionsLeft = new Map();
  for (let i = 0; i < ids.length; i += BATCH) {
    const rows = (await call(() => db.query(`select package_sessions_left($1::uuid[]) as r`, [ids.slice(i, i + BATCH)]))).rows[0].r as { patient_id: string; packages: PackageLeft[] }[];
    for (const r of rows) out.set(r.patient_id, r.packages);
  }
  return out;
}

// For a page that shows it beside its own content: under a savepoint, null when the reader refuses or fails, so the page says the sessions
// could not be read instead of "none".
export async function sessionsLeftOrNull(db: pg.ClientBase, patientIds: string[]): Promise<SessionsLeft | null> {
  await db.query("savepoint sessions_left");
  try {
    const m = await sessionsLeft(db, patientIds);
    await db.query("release savepoint sessions_left");
    return m;
  } catch (e) {
    await db.query("rollback to savepoint sessions_left");
    if (!(e instanceof CommandError)) console.error("packages: sessions left could not be read", { error: e instanceof Error ? e.name : "unknown" });
    return null;
  }
}

const day = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
export const reservedText = (n: number): string => (n > 0 ? ` (${n} lagi sudah disiapkan untuk kunjungan)` : "");
export const STATUS_TEXT: Record<PackageLeft["status"], string> = { ready: "bisa dipakai", ask_cashier: "tanya kasir" };
// "Paket Facial: sisa 3 sesi, berlaku s.d. 31 Des 2026, bisa dipakai"
export const packageLine = (p: PackageLeft): string =>
  [`${p.name}: sisa ${p.left} sesi${reservedText(p.reserved)}`,
    p.expired ? `masa berlaku habis ${day(p.valid_until)}` : `berlaku s.d. ${day(p.valid_until)}`, p.shared ? "paket bersama" : "", STATUS_TEXT[p.status]].filter(Boolean).join(", ");
