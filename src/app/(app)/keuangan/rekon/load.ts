// Rekonsiliasi (UX-22 ▸ Rekon, PR-34; T-108): the loader core. It reads the period through the one reader that owns the figures
// (recon_report, drizzle/0129: owner, finance, auditor; the actor lock first) via readRecon (decode → reconcile), and composes the props of
// the presentational view. It never recomputes a figure. The database decides who reads; data.ts puts the role gate in front, and this
// core — no `server-only` — is what the isolation case runs as another tenant's reader.
import type pg from "pg";
import { CommandError } from "../../../../lib/command";
import type { LedgerDocument } from "../../../../modules/accounting/ledger/ledger";
import { isCalendarDate } from "../../../../modules/accounting/ledger/ledger";
import type { ReconReport, Ref } from "../../../../modules/accounting/recon/recon";
import { readRecon } from "../../../../modules/accounting/recon/report";
import { documentOf } from "../buku-besar/labels";
import type { RekonProps, ScreenState } from "./model";
import { logFailure } from "../../../../lib/log";

// owner, finance, auditor: the reader's own actor set (recon_report → ledger_actor). Nav shows the page to Finance (19 :180).
export const READERS = ["owner", "finance", "auditor"] as const;
export const PATH = "/keuangan/rekon";
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LEDGER = "/keuangan/buku-besar";
export const READ_FAILED = "Rekonsiliasi belum bisa dibaca. Tidak ada yang berubah.";

export type Query = { dari?: string; sampai?: string; cabang?: string };
type DocName = { name?: string; href?: string };
export type Filters = { from: string; to: string; branch: string | null };
export type Rekon = { kind: "not-found" } | { kind: "forbidden"; role?: string } | { kind: "ok"; props: RekonProps };

const jakartaToday = (now: Date) => now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
// The period: ?dari / ?sampai when both are calendar days, in order and at most 366 days apart (the reader's bound), else this month to
// today. A malformed ?cabang is ignored (all branches); a well-formed one is asked of the reader, which answers not-found for a branch that
// is not the caller's tenant's.
export function filters(q: Query, now: Date = new Date()): Filters {
  const t = jakartaToday(now);
  const month = { from: `${t.slice(0, 8)}01`, to: t };
  const from = q.dari && isCalendarDate(q.dari) ? q.dari : month.from;
  const to = q.sampai && isCalendarDate(q.sampai) ? q.sampai : month.to;
  const ok = to >= from && (Date.parse(to) - Date.parse(from)) / 86_400_000 <= 366;
  return { ...(ok ? { from, to } : month), branch: q.cabang && UUID.test(q.cabang) ? q.cabang : null };
}

const fmt = (iso: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
export const periodLabel = (f: Filters) => (f.from === f.to ? fmt(f.from) : `${fmt(f.from)} – ${fmt(f.to)}`);

// Drill-down to the source document where a page exists that takes that id: a payment → its receipt (UX-15 struk), a receivable → Piutang.
// Every other document by the number of its bill or receipt (recon_documents), with the link the journal gives it; none found: text, no dead link.
export async function namesFor(db: pg.ClientBase, refs: Ref[], role: string): Promise<Map<string, DocName>> {
  const pays = [...new Set(refs.filter((r) => r.kind === "payment").map((r) => r.id))];
  const out = new Map<string, DocName>();
  if (pays.length) {
    for (const r of (await db.query<{ id: string; receipt_id: string }>(`select id, receipt_id from payments where id = any($1::uuid[])`, [pays])).rows) {
      out.set(`payment:${r.id}`, { href: `/kasir/struk/${r.receipt_id}` });
    }
  }
  const other = [...new Map(refs.filter((r) => r.kind !== "payment").map((r) => [`${r.kind}:${r.id}`, { kind: r.kind, id: r.id }])).values()];
  for (let i = 0; i < other.length; i += 500) {
    const found = (await db.query(`select recon_documents($1::jsonb) r`, [JSON.stringify(other.slice(i, i + 500))])).rows[0].r as { kind: string; id: string; document: LedgerDocument }[];
    for (const f of found) { const d = documentOf(f.document, role); if (d) out.set(`${f.kind}:${f.id}`, { name: d.text, href: d.href }); }
  }
  return out;
}

export async function rekonIn(db: pg.ClientBase, q: Query, now: Date = new Date(), role = ""): Promise<Rekon> {
  const f = filters(q, now);
  const branches = (await db.query<{ id: string; name: string }>(`select id, name from branches order by name, code`)).rows;
  const scope = { branches, branch: f.branch, from: f.from, to: f.to, action: PATH, period: periodLabel(f), today: jakartaToday(now) };
  const view = (state: ScreenState<ReconReport>, names = new Map<string, DocName>()): Rekon =>
    ({ kind: "ok", props: { scope, ledgerHref: `${LEDGER}?${new URLSearchParams({ dari: f.from, sampai: f.to, ...(f.branch ? { cabang: f.branch } : {}) })}`, hrefFor: (r) => names.get(`${r.kind}:${r.id}`)?.href, state } });
  await db.query("savepoint rekon_read");
  try {
    const data = await readRecon(db, { from: f.from, to: f.to, branchId: f.branch });
    // the drill-down lookup runs INSIDE the savepoint too: a failure there rolls back like a reader failure (R3 e4444cef P2)
    const names = await namesFor(db, data.items.map((i) => i.ref), role);
    await db.query("release savepoint rekon_read");
    const items = data.items.map((i) => { const name = names.get(`${i.ref.kind}:${i.ref.id}`)?.name; return name ? { ...i, ref: { ...i.ref, label: name } } : i; });
    return view({ kind: "ready", data: { ...data, items } }, names);
  } catch (e) {
    await db.query("rollback to savepoint rekon_read");
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" }; // another tenant's branch (TEN-1)
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" };
    // a reader, decoder or link-lookup fault (unexpected shape, unsafe rupiah): an error state, never a clean or empty report; logged without a payload
    logFailure("keuangan/rekon: reader failed", e);
    return view({ kind: "error", message: READ_FAILED, retryHref: `${PATH}?${new URLSearchParams({ dari: f.from, sampai: f.to, ...(f.branch ? { cabang: f.branch } : {}) })}` });
  }
}
