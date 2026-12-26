// The clock of the demo seed (HYG-DEMO-1). Eight weeks of clinic life must be written by the real commands, and almost every
// command stamps its rows with clock_timestamp() or now() and refuses a date it is given. So the seed does not date rows back:
// it lets the whole command, with every rule, trigger, number and ledger entry in it, run on an earlier clock.
//
// How, and why it cannot leak:
// - only inside the ONE database that guard.ts proved to be an empty staging database (the catalog of a database is its own;
//   other databases of the server never see this), and only between install() and remove();
// - the clock functions are renamed aside and functions of the same name take their place (the function bodies name
//   `pg_catalog` in their search_path, so nothing else would be read). A column default and the default of a function argument
//   (`p_at timestamptz DEFAULT clock_timestamp()`) hold the old function itself, not its name, so their own unchanged text is run
//   again. No rule of the application is changed: no body, row, trigger, constraint or policy;
// - remove() puts the functions back, runs the same texts again and compares them with the list it took before. Then it drops the
//   shifted functions without CASCADE: PostgreSQL refuses that while anything still reads them. Either failure is an error and
//   no credentials file is written. A run that dies half-way leaves a database without a credentials file that the seed refuses
//   and `demo:reset` recreates.
// CURRENT_DATE / CURRENT_TIMESTAMP cannot be moved; the application uses CURRENT_DATE only as a fallback for a missing argument.
// Date of this process moves with the database (sessions, TOTP and step-up compare the two).
import type pg from "pg";

const NAMES = ["clock_timestamp", "now", "transaction_timestamp"] as const; // the last one: supplier_payments_guard (0536) compares it with a time of its own row
const REAL = "demo_seed_real_";
const MAX_SHIFT = 1e13; // ms, some three hundred years
// The fence of the seed holds these two in SHARE mode; no seed command writes them.
const FENCED = ["platform_environment", "residency_attestations"];
const DEFAULTS = `
  select c.oid::regclass::text as tbl, quote_ident(a.attname) as col, pg_get_expr(d.adbin, d.adrelid) as expr
    from pg_attrdef d join pg_class c on c.oid = d.adrelid
    join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum and a.attgenerated = '' and a.attidentity = ''
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname not in ('pg_catalog', 'information_schema') and not (n.nspname = 'public' and c.relname = any($1))
     and pg_get_expr(d.adbin, d.adrelid) ~ '\\m(clock_timestamp|now)\\(\\)'
   order by 1, 2`;

// Functions with the clock in the default of an argument. Their full text (body, owner's settings) comes from the catalog.
const ARGUMENTS = `
  select p.oid::regprocedure::text as fn, pg_get_functiondef(p.oid) as def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proargdefaults is not null and pg_get_expr(p.proargdefaults, 0) ~ '\\m(clock_timestamp|now)\\(\\)'
   order by 1`;

export type DemoClock = {
  /** Moves the clock forward to `at` (never back: rows are written in the order they happened). */
  to(at: number): Promise<void>;
  /** The time the application sees now, in ms. */
  now(): number;
  /** The real clock again, and the catalog as it was. */
  remove(): Promise<void>;
};

const RealDate = globalThis.Date;

// "From now on" constants: a migration that changes a rule writes the moment it ran into a small function (product_gate_from(),
// ledger_rule_since(...)), so that a clinic with a history keeps the old rule for the old rows. The demo clinic opens on the newest
// rules: these moments move to the day before its first day, and stay there. Only a function whose whole body is that one moment counts.
const MOMENT = String.raw`(?:to_timestamp\([0-9.]+\)|DATE '\d{4}-\d\d-\d\d'|'\d{4}-\d\d-\d\d \d\d:\d\d:\d\d[^']*'::timestamptz)`;
const RULE_STARTS = `
  select pg_get_functiondef(p.oid) as def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prorettype in ('timestamptz'::regtype, 'date'::regtype)
     and p.prosrc ~ $1 order by p.proname`;

/** `opens`: the first day of the demo clinic (YYYY-MM-DD). `behind`: how far "now" of a test lies in the past, in ms (seed.ts, testNow). */
export async function installDemoClock(owner: pg.Pool, opens: string, behind = 0): Promise<DemoClock> {
  const su = await owner.query<{ ok: boolean }>(`select rolsuper as ok from pg_roles where rolname = current_user`);
  if (!su.rows[0]?.ok) throw new Error("demo seed: DATABASE_URL must be the superuser of the demo database (the clock of the seed)");

  const inTx = async (fn: (c: pg.PoolClient) => Promise<void>) => {
    const c = await owner.connect();
    try {
      await c.query("begin");
      await c.query("set local lock_timeout = '20s'");
      await fn(c);
      await c.query("commit");
    } catch (e) {
      await c.query("rollback").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  };
  type Default = { tbl: string; col: string; expr: string };
  let before: Default[] = [];
  type Argument = { fn: string; def: string };
  let argumentsBefore: Argument[] = [];
  const setDefaults = async (c: pg.PoolClient) => {
    await c.query(before.map((d) => `alter table ${d.tbl} alter column ${d.col} set default ${d.expr}`).join(";\n"));
    for (const f of argumentsBefore) await c.query(f.def);
  };

  const dayBefore = new Date(Date.parse(`${opens}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  await inTx(async (c) => {
    const starts = (await c.query<{ def: string }>(RULE_STARTS, [String.raw`^\s*SELECT\s+(CASE WHEN \w+ (=|IN) [^;]* THEN )?${MOMENT}( END)?\s*;?\s*$`])).rows;
    for (const f of starts) await c.query(f.def.replace(new RegExp(MOMENT, "g"), (m) => (m.startsWith("DATE") ? `DATE '${dayBefore}'` : `'${dayBefore} 00:00:00+00'::timestamptz`)));
    before = (await c.query<Default>(DEFAULTS, [FENCED])).rows;
    argumentsBefore = (await c.query<Argument>(ARGUMENTS)).rows;
    await c.query(`create schema demo_clock; create sequence demo_clock.shift minvalue ${-MAX_SHIFT} maxvalue ${MAX_SHIFT} start 1`);
    const shift = (await c.query<{ oid: string }>(`select 'demo_clock.shift'::regclass::oid::text as oid, setval('demo_clock.shift', 0)`)).rows[0].oid;
    for (const n of NAMES) {
      await c.query(`alter function pg_catalog.${n}() rename to ${REAL}${n}`);
      // SECURITY DEFINER: the application roles get no grant on the sequence (assertAppRole refuses public grants). One seed asks for the time some
      // 800,000 times, often once per row: so the body is one expression without a query, every name in it is qualified, and no setting is changed.
      await c.query(`create function pg_catalog.${n}() returns timestamptz language plpgsql ${n === "clock_timestamp" ? "volatile" : "stable"} security definer
        as $$ begin return pg_catalog.${REAL}${n}() operator(pg_catalog.+) pg_catalog.make_interval(secs => pg_catalog.pg_sequence_last_value(${shift}) operator(pg_catalog./) 1000.0::pg_catalog.float8); end $$`);
      await c.query(`grant execute on function pg_catalog.${n}() to public`); // the migrations take the default grant away
    }
    await setDefaults(c);
  });

  let offset = 0;
  const shifted = () => RealDate.now() + offset;
  globalThis.Date = new Proxy(RealDate, {
    construct: (t, args, nt) => (args.length === 0 ? new t(shifted()) : Reflect.construct(t, args, nt === globalThis.Date ? t : nt)),
    apply: () => new RealDate(shifted()).toString(),
    get: (t, p) => (p === "now" ? shifted : Reflect.get(t, p)),
  });

  const move = async (ms: number) => {
    await owner.query(`select setval('demo_clock.shift', $1)`, [ms]);
    offset = ms;
  };
  let first = true;
  let removed = false;
  return {
    now: shifted,
    async to(at) {
      const want = Math.min(-behind, Math.round(at - RealDate.now()));
      if (!first && want <= offset) return;
      first = false;
      await move(want);
    },
    async remove() {
      if (removed) return;
      globalThis.Date = RealDate;
      await inTx(async (c) => {
        for (const n of NAMES) {
          await c.query(`alter function pg_catalog.${n}() rename to demo_seed_shifted_${n}`);
          await c.query(`alter function pg_catalog.${REAL}${n}() rename to ${n}`);
        }
        await setDefaults(c);
        for (const n of NAMES) await c.query(`drop function pg_catalog.demo_seed_shifted_${n}()`);
        await c.query(`drop schema demo_clock cascade`);
        const after = (await c.query<Default>(DEFAULTS, [FENCED])).rows;
        const argumentsAfter = (await c.query<Argument>(ARGUMENTS)).rows;
        if (JSON.stringify([after, argumentsAfter]) !== JSON.stringify([before, argumentsBefore])) throw new Error("demo seed: the defaults did not come back as they were");
      });
      removed = true;
    },
  };
}
