// The drawer of a cash payment (KAS-02), one helper for every door that takes cash: bill, DP, Isi Saldo, member deposit, a debt of another branch. The question
// is asked inside the transaction of the command and before it, so an unanswered one stores nothing and uses no key up. The answer is a wish: the
// database checks the drawer again (cash_drawer_chosen, 0677).
import "server-only";
import { cookies } from "next/headers";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError, lockClinic } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { type ColleagueDrawer, drawerOf, type DrawerOptions, drawerOptions, type DrawerPlace, drawerRef } from "../../../modules/accounting/cash/cash";
import type { ActingContext } from "../../../modules/org/identity";
import { appPool } from "../../../modules/org/context/store";
import { drawerTime, floatName, nameParts, OTHER_DRAWER } from "./tutup/labels";

/** Where the money of one form goes: its command, whether cash is in it, and the record that names the branch. */
export type Door = DrawerPlace & { command: string; cash: boolean };
export type Drawer = { value: string; label: string; help?: string };
/** `drawers`: the question; `shift`: it is about the shift a payment without cash opens; `drawer`: the colleague whose drawer the cash went into. */
/** The drawer a form shows beside its button before anybody asked. */
export type Helping = { value: string; name: string };
export type DrawerState = { drawers?: Drawer[]; shift?: boolean; drawer?: string };
export const DRAWER_REASON: Record<string, string> = {
  drawer_closed: "Laci itu baru saja ditutup. Pilih laci lain.",
  drawer_taken: "Uang itu sudah dilanjutkan di shift lain. Pilih laci lain.",
  drawer_decided: "Shift Anda sudah memegang uang tunai, jadi uang laci lain tidak bisa dilanjutkan. Pilih laci lain.",
  drawer_waits: "Ada uang yang ditinggalkan di cabang ini. Pilih laci yang Anda pakai.",
  "drawer not found": "Laci ini tidak ada di cabang ini. Pilih laci lain.",
  drawer: "Laci itu tidak bisa dipakai di sini. Pilih laci lain.",
};
// staff.branch.shift: the colleague's drawer this person last put cash into from this browser. No right and no answer by itself: a page that takes cash shows it and
// posts it like any other choice; the server never reads it when money comes in.
const COOKIE = "kasir_laci";

class DrawerQuestion extends Error {
  constructor(readonly drawers: Drawer[], readonly shift: boolean, readonly error?: string) { super("which drawer"); }
}
/** Cash is asked about when a drawer would be passed over or a colleague's is open. A payment without cash brings no money, but the shift it opens would go on with one
 *  drawer and pass over another, and at the first cash it is too late to ask; when no drawer is gone on with, that cash asks. */
const unsaid = (o: DrawerOptions, door: Door) => (door.cash ? o.ask : o.takes && o.floats.length > 1);
const zone = async (db: Db, o: DrawerOptions) => (await db.query<{ timezone: string }>(`select timezone from branches where id = $1`, [o.branch_id])).rows[0]?.timezone ?? "Asia/Jakarta";
async function named(db: Db, all: DrawerOptions, door: Door): Promise<Drawer[]> {
  const o = door.cash ? all : { ...all, helpers: [] };
  const tz = await zone(db, o);
  return [
    ...o.helpers.map((h) => ({ value: `shift:${h.shift_id}`, label: `Laci ${nameParts(h.cashier)[0]} (saya membantu)`, help: `Dibuka ${drawerTime(h.opened_at, tz)}` })),
    ...o.floats.map((x) => ({ value: drawerRef(x), label: floatName(x, tz) })),
    // the shift that is open by its number; "own" is another drawer, with nothing of before in it
    { value: o.own_shift ? `shift:${o.own_shift}` : "own", label: o.floats.some((x) => x.own) ? OTHER_DRAWER : "Laci saya sendiri", help: o.own_shift ? "Shift Anda yang sudah terbuka" : "Shift Anda dibuka tanpa modal awal" },
  ];
}
/** What the next press of a form without a question does, said in its answer. */
async function next(db: Db, o: DrawerOptions, door: Door): Promise<string> {
  const f = o.takes && o.floats[0]; // the one float a new shift goes on with
  return f && !f.own ? `Terima lagi, lalu shift Anda melanjutkan uang ini: ${floatName(f, await zone(db, o))}.` : door.cash ? "Terima lagi, uangnya masuk ke laci Anda." : "Terima lagi, pembayarannya masuk ke shift Anda.";
}

/** Before the command, in its transaction: takes the posted drawer, else asks. A key that was already answered is not asked about: the command replays.
 *  A posted drawer always goes to the database, which does exactly that or refuses; nothing here leaves it out because the question would not be asked any more. */
export async function askDrawer(db: Db, f: FormData, door: Door): Promise<void> {
  await lockClinic(db);
  if ((await db.query(`select 1 from idempotency_records where command = $1 and key = $2 and status = 'succeeded'`, [door.command, str(f, "key")])).rows.length > 0) return;
  const choice = str(f, "drawer");
  if (!choice) {
    const o = await drawerOptions(db, door);
    const missed = f.has("drawer"); // the question stands in the form and nothing is chosen: said, not guessed
    const asks = unsaid(o, door);
    if (!asks && !missed) return;
    if (!asks && !door.cash) throw new DrawerQuestion([], true, await next(db, o, door)); // nothing is left to choose for the shift, so nothing is offered
    throw new DrawerQuestion(await named(db, o, door), !door.cash, missed ? "Pilih laci dulu." : undefined);
  } else if (!door.cash && /^shift:/i.test(choice)) throw new CommandError("ERR_INVALID_INPUT", "drawer"); // no cash: nothing goes into a drawer that is open
  await db.query(`select set_config('app.cash_drawer', $1, true)`, [choice]);
}
/** After the command, in its transaction: whose drawer the stored payment stands in, whatever was posted (a repeat gives the first answer). member_join stores its result under `r`. */
export async function paidInto(db: Db, key: string, door: Door): Promise<ColleagueDrawer | null> {
  if (!door.cash) return null;
  const { rows } = await db.query<{ receipt: string | null }>(`select coalesce(result ->> 'receipt_id', result #>> '{r,receipt_id}') as receipt from idempotency_records where command = $1 and key = $2 and status = 'succeeded'`, [door.command, key]);
  return rows[0]?.receipt ? drawerOf(db, rows[0].receipt) : null;
}
/** The answer to the question or to a refused drawer, with the drawers as they stand now; null: another refusal. `answered`: the database refused, so the key is used. */
export async function drawerAnswer(e: unknown, ctx: ActingContext, door: Door): Promise<{ answered: boolean; state: DrawerState & { error?: string } } | null> {
  if (e instanceof DrawerQuestion) return { answered: false, state: { drawers: e.drawers, shift: e.shift, ...(e.error ? { error: e.error } : {}) } };
  const error = e instanceof CommandError ? DRAWER_REASON[(e as { reason?: string }).reason ?? ""] : undefined;
  if (!error) return null;
  // Nothing is left to choose: the own shift holds cash by now, or no other drawer is open and no float would stay behind. The empty list takes the old choice out of the form, and the words say what the next press does.
  // Not read: the refused choice goes all the same, and the next press asks again when there is something to choose.
  const { drawers, instead } = await appPool().then((pool) => withTenantContext(pool, ctx, async (db) => {
    const o = await drawerOptions(db, door);
    return { drawers: unsaid(o, door) ? await named(db, o, door) : [], instead: await next(db, o, door) };
  })).catch(() => ({ drawers: [] as Drawer[], instead: "Terima lagi, lalu pilih laci bila ditanya." }));
  return { answered: true, state: { error: drawers.length ? error : error.replace(/Pilih laci (lain|yang Anda pakai)\./, instead), drawers, shift: !door.cash } };
}

/** Buka Kasir, in its transaction: what the opener said about the drawer. Nothing said: her own one, unless a float would be passed over; the page may be older than that float, so what waits is read again here. */
export async function openFrom(db: Db, ctx: ActingContext, key: string, branch: string, posted: string): Promise<{ from?: string | null; takeOver?: boolean }> {
  await lockClinic(db); // first, for every answer: the command takes its key and then the clinic, so two answers under one key would wait for each other
  if (posted === "own") return { from: null };
  if (posted === "take") return { takeOver: true }; // a page rendered before 0677; refused when that float is gone
  if (posted) return { from: posted }; // a float by its hand-over, the own undivided drawer by its shift: the database does exactly that or refuses
  if (!ctx.activeBranchId && !branch) return {}; // refused: no branch
  if ((await db.query(`select 1 from cash_shifts where open_key = $1`, [key])).rows.length > 0) return {}; // a repeat gets the first answer
  const o = await drawerOptions(db, { kind: "branch", id: branch || null });
  if (!o.own_shift && (o.floats.length > 1 || o.floats.some((x) => !x.own))) throw new CommandError("ERR_VERSION_CONFLICT", "drawer_waits");
  return {};
}
/** After the commit: the forms of this browser show that drawer until it is counted; cash into the own drawer ends that. */
export async function rememberDrawer(ctx: ActingContext, into: ColleagueDrawer | null, door?: Door): Promise<DrawerState> {
  if (!into) {
    if (door?.cash) await forgetDrawer();
    return {};
  }
  (await cookies()).set(COOKIE, [ctx.staffId, into.branch_id, into.shift_id].join("."), { httpOnly: true, sameSite: "strict", secure: process.env.APP_URL?.startsWith("https://") ?? true, path: "/", maxAge: 18 * 3600 });
  return { drawer: nameParts(into.cashier)[0] };
}
export const forgetDrawer = async () => { (await cookies()).delete(COOKIE); };
/** The colleague's drawer a form for this branch shows and posts; null: none, and the server asks when there is a question. Only while that drawer is open and the own shift has seen no cash. */
export async function helpingAt(db: Db, ctx: { staffId: string; actingRole: string }, branch: string | null): Promise<Helping | null> {
  const [staff, at, shift] = ((await cookies()).get(COOKIE)?.value ?? "").split("."); // only a wish: whatever stands in it, the page stays whole
  if (staff !== ctx.staffId || !UUID.test(at ?? "") || !branch || at !== branch || !["owner", "manager", "fo_cashier", "finance"].includes(ctx.actingRole)) return null;
  const o = await drawerOptions(db, { kind: "branch", id: branch });
  const h = o.undecided ? o.helpers.find((x) => x.shift_id === shift) : undefined;
  return h ? { value: `shift:${h.shift_id}`, name: nameParts(h.cashier)[0] } : null;
}
