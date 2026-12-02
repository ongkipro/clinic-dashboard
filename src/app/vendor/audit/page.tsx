// Konsol Vendor › Audit Vendor (UX-47, 19 §3; T-129 + HYG-024). Platform owner & vendor auditor only; masked client IP.
// The on-screen log is filterable by period (?dari= / ?sampai=, WIB dates, passed to the reader), role and outcome (?peran= / ?hasil=,
// applied to the rows the reader returned) and pages back through older rows ("Lebih lama"). Paging keys on the exact `at` the reader
// returned (?sebelum=, passed back unchanged so microseconds survive) plus how many rows at that instant were already shown
// (?lewati=): one transaction logs several actions with the same `at`, so a bare "older than" bound would skip some of them.
// lazy: more than 200 actions logged in one transaction cannot be paged past (the reader caps at 200 and returns no seq); upgrade =
// return `seq` from vendor_console_actions_list and key on (at, seq).
// The CSV export keeps its own period fields and the raw codes.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { NativeSelect } from "../../../components/ui/native-select";
import { StatusBadge } from "../../../components/ui/status-badge";
import { listVendorActions, type VendorActionRow } from "../../../modules/vendor/console/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, mayOpen, PermissionState, RefusedScreen, tenantParam, VENDOR_ROLE_LABEL, VENDOR_ROLES } from "../_lib/shell";
import s from "../_lib/console.module.css";
import { AuditExportForm } from "./actions";
import { actionLabel, reasonLabel, roleLabel } from "./labels";

export const metadata: Metadata = { title: "Audit Vendor" };

const HREF = "/vendor/audit";
const TITLE = "Audit Vendor";
const LEAD = "Catatan aksi staf vendor. Alamat IP disamarkan ke /24; ekspor CSV dibatasi kuota.";
const LIMIT = 100;
const READER_MAX = 200; // vendor_console_actions_list clamps p_limit to 1–200

// Audit rows show seconds: several actions in one minute keep their order readable.
const fmtAt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Jakarta" });
const fmtDay = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
// G-34 (PR-57): the person who acted; a service row names no person, an unknown or non-staff account shows a dash.
const actorOf = (r: VendorActionRow) => r.actorName ?? (r.actorRole?.startsWith("service:") ? "Sistem" : "—");
const when = (iso: string) => {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? `${fmtAt.format(new Date(ts))} WIB` : iso;
};
const count = new Intl.NumberFormat("id-ID");

type Q = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
// A WIB calendar date (YYYY-MM-DD) that exists; anything else is ignored.
function day(v: string | undefined): string | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}
// The cursor of "Lebih lama": the `at` of a row the reader returned, kept verbatim (an ISO timestamp with up to microseconds).
const CURSOR = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const cursorOf = (v: string | undefined): string | null => (v && CURSOR.test(v) && Number.isFinite(Date.parse(v)) ? v : null);
const skipOf = (v: string | undefined): number => (v && /^\d{1,3}$/.test(v) ? Math.min(Number(v), READER_MAX - 1) : 0);
const showDay = (d: string) => fmtDay.format(new Date(`${d}T00:00:00Z`));

export default async function AuditPage({ searchParams }: { searchParams: Promise<Q> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} />);

  const q = await searchParams;
  const tp = tenantParam(q.tenant);
  if (tp.kind === "invalid") notFound();
  const tenantId = tp.kind === "tenant" ? tp.id : null;
  const from = day(one(q.dari));
  const to = day(one(q.sampai));
  const before = cursorOf(one(q.sebelum));
  const skip = before ? skipOf(one(q.lewati)) : 0;
  const role = VENDOR_ROLES.find((r) => r === one(q.peran)) ?? null;
  const outcome = one(q.hasil) === "berhasil" ? "success" : one(q.hasil) === "ditolak" ? "denied" : null;

  // Upper bound (inclusive in the reader): the cursor of an older page (it already lies within ?sampai=), else the end of that WIB day.
  const upper = before ?? (to ? `${to}T23:59:59.999999+07:00` : null);
  const lower = from ? `${from}T00:00:00+07:00` : null;
  const want = Math.min(LIMIT + skip, READER_MAX);

  let res;
  try {
    res = await listVendorActions(await vendorPool(), gate.caller, { tenantId, from: lower, to: upper, limit: want });
  } catch (e) {
    console.error("vendor/audit: read failed", (e as { code?: string }).code ?? "unknown");
    res = { ok: false as const, code: "ERR_INTERNAL", reason: "read_error" };
  }
  const head = (
    <div className={s.head}>
      <h1 className={s.title}>{TITLE}</h1>
      <p className={s.lead}>{LEAD}</p>
    </div>
  );
  if (!res.ok) {
    if (res.code === "ERR_NOT_FOUND") notFound();
    if (res.reason === "role_not_held") return shell(<PermissionState title={TITLE} href={HREF} />);
    return shell(
      <div className={s.page}>
        {head}
        <div className={s.box} role="alert" data-state="error">
          <p className={s.boxText}>Log audit vendor belum dapat dimuat.</p>
          <Link prefetch={false} href={tenantId ? `${HREF}?tenant=${tenantId}` : HREF} className={s.plain}>
            Coba Lagi
          </Link>
        </div>
      </div>,
    );
  }

  const all: VendorActionRow[] = res.data.rows;
  // The first `skip` rows sit at exactly the cursor and were shown on the previous page.
  const read = all.slice(skip, skip + LIMIT);
  const rows = read.filter((r) => (!role || r.actorRole === role) && (!outcome || r.outcome === outcome));
  const more = all.length >= want && read.length > 0;
  const last = read.at(-1)?.at;
  const nextSkip = last ? all.slice(0, skip + read.length).filter((r) => r.at === last).length : 0;
  const keep = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const kept = { tenant: tenantId, dari: from, sampai: to, peran: role, hasil: one(q.hasil) ?? null, ...extra };
    for (const [k, v] of Object.entries(kept)) if (v) p.set(k, v);
    const qs = p.toString();
    return qs ? `${HREF}?${qs}` : HREF;
  };
  const filtered = Boolean(from || to || role || outcome || before);
  const period = from || to ? `${from ? showDay(from) : "awal"} – ${to ? showDay(to) : "hari ini"}` : "semua waktu";

  return shell(
    <div className={s.page}>
      {head}
      {tenantId ? (
        <div className={s.actions}>
          <p className={s.boxMuted}>Filter klinik aktif</p>
          <Link prefetch={false} href={keep({ tenant: null })} className={s.plain}>
            Semua klinik
          </Link>
          <Link prefetch={false} href={`/vendor/tenant/${tenantId}`} className={s.plain}>
            ‹ Detail tenant
          </Link>
        </div>
      ) : null}
      {/* A plain GET form without `action`: it submits to this page (no Server Action on the vendor host). */}
      <form method="get" className={s.form} aria-label="Saring log audit">
        {tenantId && <input type="hidden" name="tenant" value={tenantId} />}
        <div className={s.row2}>
          <div className={s.field}>
            <label className={s.label} htmlFor="audit-dari">Dari tanggal (WIB)</label>
            <input id="audit-dari" name="dari" className={s.input} type="date" defaultValue={from ?? ""} />
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="audit-sampai">Sampai tanggal (WIB)</label>
            <input id="audit-sampai" name="sampai" className={s.input} type="date" defaultValue={to ?? ""} />
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="audit-peran">Peran</label>
            <NativeSelect id="audit-peran" name="peran" defaultValue={role ?? ""}>
              <option value="">Semua peran</option>
              {VENDOR_ROLES.map((r) => (
                <option key={r} value={r}>{VENDOR_ROLE_LABEL[r]}</option>
              ))}
            </NativeSelect>
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="audit-hasil">Hasil</label>
            <NativeSelect id="audit-hasil" name="hasil" defaultValue={one(q.hasil) ?? ""}>
              <option value="">Semua hasil</option>
              <option value="berhasil">Berhasil</option>
              <option value="ditolak">Ditolak</option>
            </NativeSelect>
          </div>
        </div>
        <div className={s.actions}>
          <button type="submit" className={s.plain}>Terapkan</button>
          {filtered && (
            <Link prefetch={false} className={s.plain} href={tenantId ? `${HREF}?tenant=${tenantId}` : HREF}>
              Hapus Filter
            </Link>
          )}
        </div>
      </form>
      <AuditExportForm tenantId={tenantId} from={from} to={to} />
      <p className={s.lead} data-count={rows.length}>
        {count.format(rows.length)} catatan · {period}
        {before ? " · catatan lebih lama" : more ? ` · menampilkan ${count.format(LIMIT)} catatan terbaru` : ""}
      </p>
      {rows.length === 0 ? (
        <div className={s.box} role="status" data-state={filtered ? "filtered-empty" : "empty"}>
          <p className={s.boxText}>{filtered ? "Tidak ada catatan untuk filter ini." : "Belum ada catatan aksi vendor pada cakupan ini."}</p>
        </div>
      ) : (
        <>
          <div className={s.tableWrap} role="region" aria-label="Log audit vendor" tabIndex={0}>
            <table className={s.table}>
              <caption className="sr-only">Log audit vendor</caption>
              <thead>
                <tr>
                  <th scope="col">Waktu</th>
                  <th scope="col">Aksi</th>
                  <th scope="col">Pelaku</th>
                  <th scope="col">Peran</th>
                  <th scope="col">Klinik</th>
                  <th scope="col">Hasil</th>
                  <th scope="col">IP</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{when(r.at)}</td>
                    <th scope="row" title={r.action}>
                      {actionLabel(r.action)}
                      {reasonLabel(r.reasonCode) ? <p className={s.help} title={r.reasonCode ?? undefined}>{reasonLabel(r.reasonCode)}</p> : null}
                    </th>
                    <td>{actorOf(r)}</td>
                    <td>{roleLabel(r.actorRole)}</td>
                    <td>
                      {r.tenantId ? (
                        <Link prefetch={false} className={s.quietLink} href={`${HREF}?tenant=${r.tenantId}`}>
                          {r.tenantName ?? "Belum ada nama badan usaha"}
                        </Link>
                      ) : (
                        "Platform"
                      )}
                    </td>
                    <td>
                      <StatusBadge tone={r.outcome === "success" ? "success" : "warning"}>
                        {r.outcome === "success" ? "Berhasil" : "Ditolak"}
                      </StatusBadge>
                    </td>
                    <td>{r.clientIp ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={s.cards} aria-label="Log audit vendor">
            {rows.map((r) => (
              <li key={r.id} className={s.card}>
                <div className={s.header}>
                  <p className={s.cardTitle}>{actionLabel(r.action)}</p>
                  <StatusBadge tone={r.outcome === "success" ? "success" : "warning"}>
                    {r.outcome === "success" ? "Berhasil" : "Ditolak"}
                  </StatusBadge>
                </div>
                {reasonLabel(r.reasonCode) && <p className={s.help}>{reasonLabel(r.reasonCode)}</p>}
                <dl className={s.pairs}>
                  <div><dt>Waktu</dt><dd>{when(r.at)}</dd></div>
                  <div><dt>Pelaku</dt><dd>{actorOf(r)}</dd></div>
                  <div><dt>Peran</dt><dd>{roleLabel(r.actorRole)}</dd></div>
                  <div>
                    <dt>Klinik</dt>
                    <dd>
                      {r.tenantId ? (
                        <Link prefetch={false} className={s.quietLink} href={`${HREF}?tenant=${r.tenantId}`}>
                          {r.tenantName ?? "Belum ada nama badan usaha"}
                        </Link>
                      ) : (
                        "Platform"
                      )}
                    </dd>
                  </div>
                  <div><dt>IP</dt><dd>{r.clientIp ?? "—"}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
      {(more || before) && (
        <div className={s.actions}>
          {before && (
            <Link prefetch={false} className={s.plain} href={keep({})}>
              Terbaru
            </Link>
          )}
          {more && last && (
            <Link prefetch={false} className={s.plain} href={keep({ sebelum: last, lewati: String(nextSkip) })}>
              Lebih lama
            </Link>
          )}
        </div>
      )}
    </div>,
  );
}
