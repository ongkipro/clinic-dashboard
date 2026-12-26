// Jadwal Dokter (q-market-1, 0323): the next days of every doctor over all branches, for the roles that answer the patient and cannot open Jadwal
// Staf. The database decides who reads and where the reader may book (doctor_schedule); a day of leave carries no shift, so nothing here says why.
import type pg from "pg";
import { CommandError } from "../../../lib/command";

export type ScheduleBranch = {
  id: string; name: string; timezone: string; address: string | null; whatsapp: string | null; today: string;
  book: boolean; // this role may make an appointment here
  rostered: string[]; // the days for which anybody's hours were entered
  closures: { date: string; from: string | null; until: string | null }[];
};
export type DoctorShift = { branch: string; date: string; kind: "work" | "break"; starts: string; ends: string };
export type ScheduleDoctor = { id: string; name: string; branches: string[]; shifts: DoctorShift[] };
export type DoctorSchedule = { days: number; branches: ScheduleBranch[]; doctors: ScheduleDoctor[] };

export async function doctorSchedule(db: pg.ClientBase): Promise<DoctorSchedule> {
  try {
    return (await db.query(`select doctor_schedule() as r`)).rows[0].r;
  } catch (e) {
    throw /^ERR_FORBIDDEN:/.test((e as { message?: string }).message ?? "") ? new CommandError("ERR_FORBIDDEN") : e;
  }
}
