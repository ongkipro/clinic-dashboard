// Reads the lock order out of the function bodies in the database (ARCHITECTURE.md, "Lock order"): staff_access:<tenant>, then rows and the other keyed
// locks, then audit:<tenant>. It follows calls and the triggers of the tables a body writes, in the order of the text, branch by branch: what a branch
// that ends in RETURN or RAISE did is not held behind it, and a staff_access lock inside an IF counts behind it only when the condition is one of LOCK_IF.
// Not seen: dynamic SQL, waits on a unique key, and which rows of a table are meant.
import type pg from "pg";

type Fn = { name: string; src: string; trigger: boolean; app: boolean; entry: boolean };
type Trigger = { tbl: string; fn: string; type: number };
type Mode = "key share" | "share" | "no key update" | "update";
type Step = { at: number; kind: "staff" | "audit" | "lock" | "call" | "if" | "else" | "end" | "exit"; name: string; noClinic?: boolean } | { at: number; kind: "row"; name: string; mode: Mode } | { at: number; kind: "write"; name: string; op: "insert" | "update" | "delete" };
type Lock = { kind: "audit" | "lock"; name: string; via: string };
// staff: takes staff_access somewhere; sure: has it at the end on every way through; early / late: rows locked without / with the audit lock.
type Sum = { before: Lock[]; staff: boolean; sure: boolean; audit: boolean; all: Set<string>; early: Map<string, Set<Mode>>; late: Map<string, Set<Mode>> };
export type Finding = { fn: string; what: string };

// Conditions under which no lock is needed when they are false: there is no clinic, or the caller asked for the version that only reads.
const LOCK_IF = /\bis\s+not\s+null\b|^\s*p_(?:lock|write)\b/i;
const CONFLICT: Record<Mode, Mode[]> = { "key share": ["update"], share: ["no key update", "update"], "no key update": ["share", "no key update", "update"], update: ["key share", "share", "no key update", "update"] };

const blank = (s: string) => s.replace(/'(?:[^']|'')*'/g, (x) => `'${" ".repeat(x.length - 2)}'`);

function steps(src: string, known: Set<string>): Step[] {
  const s = src.replace(/\/\*[\s\S]*?\*\//g, (x) => " ".repeat(x.length)).replace(/--[^\n]*/g, (x) => " ".repeat(x.length));
  const out: Step[] = [];
  for (const m of s.matchAll(/pg_advisory_xact_lock(?:_shared)?\s*\(\s*(?:hashtextextended\s*\(\s*)?(?:'([a-z_]+)|([a-z._]+))/g)) {
    const key = m[1] ?? m[2];
    out.push({ at: m.index, kind: key === "staff_access" ? "staff" : key === "audit" ? "audit" : "lock", name: `key ${key}` });
  }
  const b = blank(s);
  for (const m of b.matchAll(/\b(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/g)) {
    if (!known.has(m[1]) || /insert\s+into\s+$/i.test(b.slice(Math.max(0, m.index - 20), m.index))) continue;
    // Without a clinic (fifth argument NULL) these write no clinic audit row, so they take no audit lock.
    const noClinic = /^vendor_(?:log|guard|console_writer)$/.test(m[1]) && /^(?:(?:[^,()[\]]|\[[^\]]*\]|\([^()]*\))*,){4}\s*NULL\b/i.test(b.slice(m.index + m[0].length));
    if (noClinic && m[1] === "vendor_log") continue;
    out.push({ at: m.index, kind: "call", name: m[1], noClinic });
  }
  for (const m of b.matchAll(/\b(insert\s+into|update|delete\s+from)\s+(?:only\s+)?public\.([a-z_0-9]+)/gi)) {
    out.push({ at: m.index, kind: "write", name: m[2], op: m[1].slice(0, 6).toLowerCase() as "insert" });
  }
  for (const m of b.matchAll(/\bfor\s+(no\s+key\s+update|update|key\s+share|share)\b(?:\s+of\s+([a-z_0-9]+))?/gi)) {
    const from = b.slice(b.lastIndexOf(";", m.index) + 1, m.index);
    for (const t of from.matchAll(/\b(?:from|join)\s+public\.([a-z_0-9]+)(?:\s+(?:as\s+)?([a-z_0-9]+))?/gi)) {
      if (!m[2] || m[2] === t[2] || m[2] === t[1]) out.push({ at: m.index, kind: "row", name: t[1], mode: m[1].toLowerCase().replace(/\s+/g, " ") as Mode });
    }
  }
  // The branches of IF. CASE has ELSE and END too, so both are followed.
  const open: string[] = [];
  for (const m of b.matchAll(/\bend\s+(?:if|loop|case)\b|\b(?:if|elsif|else|case|begin|end|return|raise\s+exception)\b/gi)) {
    const w = m[0].toLowerCase().replace(/\s+/g, " ");
    if (w === "if" && /(?:^|;|\bthen|\belse|\bbegin|\bloop)\s*$/i.test(b.slice(Math.max(0, m.index - 40), m.index))) {
      open.push(w);
      out.push({ at: m.index, kind: "if", name: b.slice(m.index + 2, b.slice(m.index).search(/\bthen\b/i) + m.index) });
    } else if (w === "case" || w === "begin") open.push(w);
    else if (w === "end" || w === "end case") open.pop();
    else if (w === "end if") { open.pop(); out.push({ at: m.index, kind: "end", name: "" }); }
    else if (open.at(-1) === "if" && (w === "elsif" || w === "else")) out.push({ at: m.index, kind: "else", name: w });
    else if (w === "return" ? /^return\s+(?!next\b|query\b)|^return;/i.test(b.slice(m.index)) : w === "raise exception") out.push({ at: b.indexOf(";", m.index), kind: "exit", name: "" });
  }
  return out.sort((x, y) => x.at - y.at);
}

/** `ownTransaction`: functions that write a clinic's audit row as a service, alone in their transaction, so no staff_access can follow. */
export async function lockOrderFindings(db: pg.ClientBase, ownTransaction: ReadonlySet<string>): Promise<Finding[]> {
  const fns = (await db.query<Fn>(
    `select p.proname as name, p.prosrc as src, p.prorettype = 'trigger'::regtype as trigger, has_function_privilege('clinic_app', p.oid, 'execute') as app,
            exists (select 1 from unnest(array['clinic_app','clinic_auth','clinic_vendor','clinic_operator','clinic_executor']) r where has_function_privilege(r, p.oid, 'execute')) as entry
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
        and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e') order by 1`)).rows;
  const triggers = (await db.query<Trigger>(
    `select c.relname as tbl, p.proname as fn, t.tgtype::int as type from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
      where not t.tgisinternal and not t.tgdeferrable and c.relnamespace = 'public'::regnamespace order by t.tgname`)).rows;
  const known = new Set(fns.map((f) => f.name));
  const byName = new Map<string, Step[][]>();
  for (const f of fns) byName.set(f.name, [...(byName.get(f.name) ?? []), steps(f.src, known)]);
  const BIT = { insert: 4, delete: 8, update: 16 }; // pg_trigger.tgtype: 1 = for each row, 2 = before
  const fires = (tbl: string, op: keyof typeof BIT, when: "statement" | "row" | "after") => triggers.filter((t) => t.tbl === tbl && t.type & BIT[op]
    && (when === "after" ? !(t.type & 2) : t.type & 2 && (when === "row") === !!(t.type & 1))).map((t) => t.fn);

  const parents = new Map<string, string[]>();
  for (const x of (await db.query<{ child: string; parent: string }>(`select distinct c.relname as child, f.relname as parent from pg_constraint k join pg_class c on c.oid = k.conrelid
      join pg_class f on f.oid = k.confrelid where k.contype = 'f' and k.connamespace = 'public'::regnamespace`)).rows) parents.set(x.child, [...(parents.get(x.child) ?? []), x.parent]);

  const memo = new Map<string, Sum>();
  const sum = (name: string, stack: string[]): Sum => {
    const done = memo.get(name);
    if (done) return done;
    const r: Sum = { before: [], staff: false, sure: true, audit: false, all: new Set(), early: new Map(), late: new Map() };
    if (stack.includes(name)) return r;
    for (const body of byName.get(name) ?? []) {
      let staff = false; let audit = false; let gone = false; // gone: this branch has ended in RETURN or RAISE
      const branches: { staff: boolean; audit: boolean; lockIf: boolean; hasElse: boolean; ends: { staff: boolean; audit: boolean }[] }[] = [];
      const ends = { staff: true, audit: false }; // over every way out of the body
      const leave = () => { ends.staff &&= staff; ends.audit ||= audit; };
      const row = (t: string, m: Mode) => {
        if (audit && [...(r.early.get(t) ?? [])].some((h) => CONFLICT[h].length >= CONFLICT[m].length)) return; // this body has the row already
        const to = audit ? r.late : r.early;
        to.set(t, (to.get(t) ?? new Set<Mode>()).add(m));
      };
      const lock = (l: Lock) => {
        r.all.add(l.name);
        if (!staff && !r.before.some((x) => x.kind === l.kind && x.name === l.name)) r.before.push(l);
      };
      const enter = (fn: string, noClinic?: boolean) => {
        const x = sum(fn, [...stack, name]);
        for (const l of x.before) if (!noClinic || l.kind !== "audit") lock({ ...l, via: `${name} > ${l.via}` });
        for (const t of x.all) if (!noClinic || t !== "key audit") r.all.add(t);
        for (const [t, ms] of [...x.early, ...(audit ? x.late : [])]) for (const m of ms) row(t, m);
        if (!audit) for (const [t, ms] of x.late) for (const m of ms) r.late.set(t, (r.late.get(t) ?? new Set<Mode>()).add(m));
        r.staff ||= x.staff;
        staff ||= x.staff && x.sure;
        audit ||= x.audit && !noClinic && fn !== "vendor_guard"; // it writes an entry only when it refuses, and then its caller returns
      };
      for (const s of body) {
        if (s.kind === "if") branches.push({ staff, audit, lockIf: LOCK_IF.test(s.name), hasElse: false, ends: [] });
        else if (s.kind === "else" || s.kind === "end") {
          const b = branches.at(-1);
          if (!b) continue;
          if (!gone) b.ends.push({ staff, audit });
          gone = false;
          if (s.kind === "else") { b.hasElse = s.name === "else"; ({ staff, audit } = b); continue; }
          branches.pop();
          if (!b.hasElse && !(b.lockIf && b.ends.some((e) => e.staff))) b.ends.push({ staff: b.staff, audit: b.audit });
          gone = b.ends.length === 0;
          staff = !gone && b.ends.every((e) => e.staff);
          audit = b.ends.some((e) => e.audit);
        } else if (s.kind === "exit") { if (!gone && branches.length) gone = true; }
        else if (s.kind === "staff") staff = r.staff = true;
        else if (s.kind === "call") enter(s.name, s.noClinic);
        else if (s.kind === "write") {
          fires(s.name, s.op, "statement").forEach((f) => enter(f));
          if (s.op !== "insert") { row(s.name, s.op === "delete" ? "update" : "no key update"); lock({ kind: "lock", name: s.name, via: name }); } // PostgreSQL locks the row before a BEFORE ROW trigger runs
          fires(s.name, s.op, "row").forEach((f) => enter(f));
          if (s.op === "insert") for (const p of parents.get(s.name) ?? []) row(p, "key share");
          fires(s.name, s.op, "after").forEach((f) => enter(f));
        } else if (s.kind === "row") { row(s.name, s.mode); lock({ kind: "lock", name: s.name, via: name }); }
        else { if (s.kind === "audit") audit = true; lock({ kind: s.kind, name: s.name, via: name }); }
      }
      leave();
      r.sure &&= ends.staff;
      r.audit ||= ends.audit;
    }
    memo.set(name, r);
    return r;
  };

  const entries = fns.filter((f) => f.entry && !f.trigger).map((f) => ({ f, s: sum(f.name, []) }));
  // What some function locks while it holds staff_access.
  const under = new Map<string, string[]>();
  for (const { f, s } of entries) if (s.staff) for (const t of s.all) if (!s.before.some((l) => l.name === t)) under.set(t, [...(under.get(t) ?? []), f.name]);
  const out: Finding[] = [];
  for (const { f, s } of entries) {
    for (const l of s.before) {
      if (l.kind === "audit") {
        if (s.staff) out.push({ fn: f.name, what: `audit before staff_access (${l.via})` });
        else if (f.app && !ownTransaction.has(f.name)) out.push({ fn: f.name, what: `audit without staff_access (${l.via})` });
      } else if (s.staff && under.has(l.name)) out.push({ fn: f.name, what: `${l.name} before staff_access (${l.via}); ${under.get(l.name)![0]} locks them the other way round` });
    }
  }
  // A function that writes a clinic's entry without staff_access is ordered against the clinic by the audit lock alone: a row it holds by then may not be one
  // that another function asks for while it holds the audit lock.
  for (const { f, s } of entries) if (!s.staff && s.all.has("key audit")) for (const [t, ms] of s.early) {
    const other = entries.find((x) => x.f !== f && x.s.staff && [...ms].some((m) => CONFLICT[m].some((c) => x.s.late.get(t)?.has(c))));
    if (other) out.push({ fn: f.name, what: `${t} before audit without staff_access; ${other.f.name} locks it after audit` });
  }
  return out;
}
