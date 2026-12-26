// P08 (0277): the DP terms the owner switched on (deposit_legal_get, deposit_legal_record), a late patient (appointment_late_options and its three
// commands), an unpaid online booking (booking_hold_*) and what the appointment's page reads about them. Each run seeds in B its own bookings. As B's staff
// (positive control) everything succeeds; as the same role of A nothing of B is read and every write is refused. Synthetic data (MIG-2).
// The file name comes before public-booking.cases.ts, which leaves a branch rule of SET-10 in B that switches DP off.
import { CommandError } from "../../../src/lib/command";
import { receiveDeposit } from "../../../src/modules/cashier/deposits/deposits";
import {
  arriveLate, bookAgain, deskFacts, endHold, holdProof, lapsedHolds, lateOptions, noRoomToday, recordLateMoney, releaseSlot, waiveDeposit,
} from "../../../src/modules/cashier/deposits/holds";
import { depositLegal, recordDepositLegal } from "../../../src/modules/cashier/deposits/terms";
import { changeSetting } from "../../../src/modules/settings/settings";
import { defineCases, type IsolationEnv } from "../case";
import { base, book, guardOff, k, mine, ok, outcome } from "./dp-gratis.cases";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const lawyer = (env: IsolationEnv) => `Advokat Rahasia ${env.victim.tenantId.slice(0, 8)}`;
const names = new Map<string, string>();
const marker = (env: IsolationEnv) => names.get(env.victim.tenantId) ?? "";
// B's branch has no roster here: reaching the slot check, or before it a check of the day ("start", "not_today": in the minutes around midnight), proves the booking was found; another clinic never gets that far.
const reached = <T>(p: Promise<T>) => p.catch((e) => { if (e instanceof CommandError && ["slot_taken", "still_room", "start", "not_today"].includes((e as { reason?: string }).reason ?? "")) return null; throw e; });

async function seed(env: IsolationEnv) {
  const s = await base(env);
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const quarter = (d: Date) => new Date(Math.ceil(d.getTime() / 900_000) * 900_000); // a booking starts on a quarter of an hour
  const held = async (hold: number, start = 600) => {
    const id = await book(env, s, await s.patient(), quarter(at(start)));
    await guardOff(env, "appointments", () => env.owner.query(`update appointments set state = 'held', channel = 'online', hold_until = now() + make_interval(mins => $2), ends_at = starts_at + interval '30 minutes' where id = $1`, [id, hold]));
    return id;
  };
  const late = async () => {
    const id = await book(env, s, await s.patient(), at(-20));
    await env.owner.query(`insert into rooms (tenant_id, branch_id, name, kind) select $1, $2, 'Ruang Syarat DP', 'consultation' where not exists (select 1 from rooms where branch_id = $2 and name = 'Ruang Syarat DP')`, [s.t, s.b]);
    return id;
  };
  const dp = (on: boolean) => s.of("owner", (db) => changeSetting(db, on ? { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji isolasi syarat" } : { key: "SET-10", branchId: null, restore: true, reason: "Kembali ke bawaan" }));
  return { s, held, late, dp };
}

export default defineCases(
  { kind: "route", id: "/pengaturan/syarat-dp", expect: "filtered", marker: lawyer, async run(env) {
    const { s } = await seed(env);
    env.victimSecret(lawyer(env));
    await s.of("owner", (db) => recordDepositLegal(db, k(), { kind: "approved", approvedOn: today(), responsible: "Pemilik Sintetis", lawyer: lawyer(env), warned: true, termsVersion: 2, forfeits: true, maxAmount: 900_000 }));
    return mine(env, "owner", depositLegal).then(ok);
  } },
  { kind: "action", id: "app/(app)/pengaturan/syarat-dp/actions", marker: lawyer, async run(env) {
    const { s } = await seed(env);
    env.victimSecret(lawyer(env));
    await s.of("owner", (db) => recordDepositLegal(db, k(), { kind: "approved", approvedOn: today(), responsible: "Pemilik Sintetis", lawyer: lawyer(env), warned: true, termsVersion: 2, forfeits: true, maxAmount: 900_000 }));
    // withdrawing finds only the caller's own answer: A has none, so B's stays
    const attempts = { withdraw: await outcome(mine(env, "owner", (db) => recordDepositLegal(db, k(), { kind: "withdrawn", approvedOn: today(), responsible: "Pemilik Lain" }))) };
    const left = (await mine(env, "owner", depositLegal)).history.map((x) => x.lawyer);
    return { attempts, body: { ...attempts, left } };
  } },
  { kind: "route", id: "/jadwal/[id]/terlambat", expect: "not-found", marker: () => "releaseFrom", async run(env) {
    const { late } = await seed(env);
    const id = await late();
    return mine(env, "fo_cashier", (db) => lateOptions(db, id)).then(ok, (e) => { if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { status: 404, body: null }; throw e; });
  } },
  { kind: "action", id: "app/(app)/jadwal/hold-actions", marker, async run(env) {
    const { s, held, late, dp } = await seed(env);
    await dp(true);
    try {
      const [proof, end, waive, lapsed, again, money] = [await held(60), await held(60), await held(60), await held(-5), await held(-5), await held(-5)];
      const release = await late(), arrive = await late(), full = await late();
      await env.owner.query(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) select tenant_id, branch_id, id, 'room', gen_random_uuid(), starts_at, ends_at from appointments where id = $1`, [release]).catch(() => null);
      await s.of("fo_cashier", (db) => receiveDeposit(db, k(), full, { method: "cash", cashTendered: 200_000 }));
      names.set(env.victim.tenantId, lapsed);
      const attempts = {
        proof: await outcome(mine(env, "fo_cashier", (db) => holdProof(db, k(), proof, "TRF-900100"))),
        end: await outcome(mine(env, "fo_cashier", (db) => endHold(db, k(), end, "Uji isolasi"))),
        waive: await outcome(mine(env, "manager", (db) => waiveDeposit(db, k(), waive, "Uji isolasi"))),
        again: await outcome(reached(mine(env, "fo_cashier", (db) => bookAgain(db, k(), again)))),
        money: await outcome(mine(env, "fo_cashier", (db) => recordLateMoney(db, k(), money, { amount: 200_000, reference: `TRF-${k().slice(0, 8)}`, sentAt: new Date(Date.now() - 60_000), outcome: "balance" }))),
        release: await outcome(mine(env, "fo_cashier", (db) => releaseSlot(db, k(), release)).catch((e) => { if ((e as { reason?: string }).reason === "slot_released") return null; throw e; })),
        arrive: await outcome(reached(mine(env, "fo_cashier", (db) => arriveLate(db, k(), arrive, new Date(Math.ceil(Date.now() / 900_000) * 900_000 + 900_000))))),
        full: await outcome(reached(mine(env, "fo_cashier", (db) => noRoomToday(db, k(), full)))),
        facts: await outcome(mine(env, "fo_cashier", (db) => deskFacts(db, proof))),
        lapsed: await outcome(mine(env, "fo_cashier", (db) => lapsedHolds(db, s.b))),
      };
      return { attempts, body: { ...attempts, mine: (await mine(env, "fo_cashier", (db) => lapsedHolds(db, env.actor.branchId))).map((x) => x.id) } };
    } finally {
      await dp(false);
    }
  } },
);
