// T-129 + HYG-024 (RATE-5, SEC-16): Audited vendor action CSV export.
// - Rate-limited inside SQL (<= 5 exports / 5 min per account under advisory lock) with 10-minute step-up.
// - Hard sync cap <= 10,000 rows; client_ip masked in SQL (/24 for IPv4, 'masked' otherwise).
// - Neutralizes CSV spreadsheet formula injection (needsCsvPrefix: a leading control character, or =, +, -, @ after optional whitespace) with RFC 4180 quoting.
import type pg from "pg";
import { needsCsvPrefix } from "../../export/csv";
import { withAuthorityRecheck } from "../authority";
import type { ConsoleCall } from "../tenants/tenants";
import { aboutText } from "./about";
import type { ActionFilter, ConsoleAnswer, VendorActionRow } from "./console";

export function csvCell(raw: string | null | undefined): string {
  const s = raw ?? "";
  const safe = needsCsvPrefix(s) ? `'${s}` : s;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export function formatVendorActionsCsv(rows: readonly VendorActionRow[]): string {
  const header = "id,at,actor_name,actor_role,action,tenant_id,tenant_name,outcome,reason_code,client_ip,about";
  const lines = rows.map((r) =>
    [
      csvCell(r.id),
      csvCell(r.at),
      csvCell(r.actorName),
      csvCell(r.actorRole),
      csvCell(r.action),
      csvCell(r.tenantId),
      csvCell(r.tenantName),
      csvCell(r.outcome),
      csvCell(r.reasonCode),
      csvCell(r.clientIp),
      csvCell(aboutText(r.about)),
    ].join(","),
  );
  return `${[header, ...lines].join("\r\n")}\r\n`;
}

export async function exportVendorActionsCsv(
  db: pg.Pool | pg.ClientBase,
  c: ConsoleCall,
  opts: { tenantId?: string | null; from?: string | null; to?: string | null } & ActionFilter = {},
): Promise<ConsoleAnswer<{ count: number; csv: string; rows: VendorActionRow[] }>> {
  const tenant = opts.tenantId ?? null;
  return withAuthorityRecheck(db, c, "vendor_console_actions_export", { tenant }, async () => {
    type Raw =
      | { ok: true; count: number; rows: VendorActionRow[] }
      | { ok: false; code: string; reason: string; count?: number; max?: number };
    const r = await db.query<{ r: Raw }>(
      `select vendor_console_actions_export($1, $2, $3::uuid, $4::timestamptz, $5::timestamptz, $6, $7, $8::uuid) as r`,
      [c.token, c.ip, tenant, opts.from ?? null, opts.to ?? null, opts.role ?? null, opts.outcome ?? null, opts.staffId ?? null],
    );
    const out = r.rows[0].r;
    if (!out.ok) {
      return { ok: false, code: out.code, reason: out.reason, ...(out.count !== undefined ? { count: out.count, max: out.max } : {}) };
    }
    return { ok: true, data: { count: out.count, rows: out.rows, csv: formatVendorActionsCsv(out.rows) } };
  });
}
