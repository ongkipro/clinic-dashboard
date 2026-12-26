// Konsol Pengelola › Catatan Aktivitas (UX-47, 19 §3; T-129 + HYG-024). Platform owner & vendor auditor only; masked client IP.
// The log is filtered by period (?dari= / ?sampai=, WIB dates), role, person and outcome (?peran= / ?orang= / ?hasil=), all in the database, and pages back through older rows ("Lebih lama"). Paging keys on the exact `at` the reader
// returned (?sebelum=, passed back unchanged so microseconds survive) plus how many rows at that instant were already shown
// (?lewati=): one transaction logs several actions with the same `at`, so a bare "older than" bound would skip some of them.
// lazy: more than 200 actions logged in one transaction cannot be paged past (the reader caps at 200 and returns no seq); upgrade =
// return `seq` from vendor_console_actions_list and key on (at, seq).
// The list starts with changes and refusals; "Semua" (?lihat=semua) adds the page views (0400). Nothing is left out of the log or the CSV.
// Unduh CSV takes the same filters, always with the page views, and keeps the raw codes.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AT, UntilTier } from "../../../components/templates/data-table";
import { FormDatePicker } from "../../../components/ui/form-date";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { NativeSelect } from "../../../components/ui/native-select";
import { StatusBadge } from "../../../components/ui/status-badge";
import { aboutText } from "../../../modules/vendor/console/about";
import { listVendorActions, type VendorActionRow } from "../../../modules/vendor/console/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, tenantParam, VENDOR_ROLE_LABEL, VENDOR_ROLES } from "../_lib/shell";
import s from "../_lib/console.module.css";
import { AuditExportForm } from "./actions";
import { actionLabel, reasonLabel, roleLabel } from "./labels";

export const metadata: Metadata = { title: "Catatan Aktivitas" };

const HREF = "/vendor/audit";
const TITLE = "Catatan Aktivitas";
const LEAD = "Apa yang dilakukan tim KlinikMu dan sistem di konsol ini. Alamat jaringan ditampilkan sebagian.";
const LIMIT = 50;
const READER_MAX = 200; // vendor_console_actions_list clamps p_limit to 1–200

// Audit rows show seconds: several actions in one minute keep their order readable.
const fmtDate = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
const fmtTime = new Intl.DateTimeFormat("id-ID", { timeStyle: "medium", timeZone: "Asia/Jakarta" });
const fmtDay = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
// G-34 (PR-57): the person who acted; a service row names no person, an unknown or non-staff account has none.
const actorOf = (r: VendorActionRow) => r.actorName ?? (r.actorRole?.startsWith("service:") ? "Sistem" : null);
// The person's role; a service's code ("service:…") stays in the CSV.
const roleOf = (r: VendorActionRow) => (r.actorRole && !r.actorRole.startsWith("service:") ? roleLabel(r.actorRole) : null);
const when = (iso: string): [date: string, time: string] => {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? [fmtDate.format(new Date(ts)), `${fmtTime.format(new Date(ts))} WIB`] : [iso, ""];
};
const count = new Intl.NumberFormat("id-ID");
const NOTHING = <><span aria-hidden="true" className="text-muted-foreground">-</span><span className="sr-only">Tidak ada</span></>;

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
  const everything = one(q.lihat) === "semua";
  const staffId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(one(q.orang) ?? "") ? one(q.orang)! : null;
  const outcome = one(q.hasil) === "berhasil" ? "success" : one(q.hasil) === "ditolak" ? "denied" : null;

  // Upper bound (inclusive in the reader): the cursor of an older page (it already lies within ?sampai=), else the end of that WIB day.
  const upper = before ?? (to ? `${to}T23:59:59.999999+07:00` : null);
  const lower = from ? `${from}T00:00:00+07:00` : null;
  const want = Math.min(LIMIT + skip, READER_MAX);

  let res;
  try {
    res = await listVendorActions(await vendorPool(), gate.caller, { tenantId, from: lower, to: upper, limit: want, changesOnly: !everything, role, outcome, staffId });
  } catch (e) {
    console.error("vendor/audit: read failed", (e as { code?: string }).code ?? "unknown");
    res = { ok: false as const, code: "ERR_INTERNAL", reason: "read_error" };
  }
  const head = (exportable: boolean) => (
    <PageHead href={HREF} title={TITLE} lead={LEAD} actions={exportable && <AuditExportForm key={[tenantId, from, to, role, outcome, staffId].join("|")} {...{ tenantId, from, to, role, outcome, staffId }} />} />
  );
  if (!res.ok) {
    if (res.code === "ERR_NOT_FOUND") notFound();
    if (res.reason === "role_not_held") return shell(<PermissionState title={TITLE} href={HREF} />);
    return shell(
      <div className={s.page}>
        {head(false)}
        <div className={s.box} role="alert" data-state="error">
          <p className={s.boxText}>Catatan aktivitas belum dapat dimuat.</p>
          <Link prefetch={false} href={tenantId ? `${HREF}?tenant=${tenantId}` : HREF} className={s.plain}>
            Coba Lagi
          </Link>
        </div>
      </div>,
    );
  }

  const all: VendorActionRow[] = res.data.rows;
  // The first `skip` rows sit at exactly the cursor and were shown on the previous page.
  const rows = all.slice(skip, skip + LIMIT);
  const more = all.length >= want && rows.length > 0;
  const last = rows.at(-1)?.at;
  const nextSkip = last ? all.slice(0, skip + rows.length).filter((r) => r.at === last).length : 0;
  const keep = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const kept = { tenant: tenantId, dari: from, sampai: to, peran: role, orang: staffId, hasil: outcome && one(q.hasil)!, lihat: everything ? "semua" : null, ...extra };
    for (const [k, v] of Object.entries(kept)) if (v) p.set(k, v);
    const qs = p.toString();
    return qs ? `${HREF}?${qs}` : HREF;
  };
  const filtered = Boolean(from || to || role || staffId || outcome || before);
  const period = from || to ? `${from ? showDay(from) : "awal"} sampai ${to ? showDay(to) : "hari ini"}` : "semua waktu";

  const network = rows.some((r) => r.clientIp); // a column that says nothing in every row is left out
  const reversed = Boolean(from && to && from > to);
  // `tall`: in a line of small text the tap area reaches 44 px without making the row taller.
  const clinic = (r: VendorActionRow, tall = false) =>
    r.tenantId ? (
      <Link prefetch={false} className={`${s.quietLink} ${tall ? "relative after:absolute after:inset-x-0 after:-inset-y-3.5" : ""}`} href={`${HREF}?tenant=${r.tenantId}`}>
        {r.tenantName ?? "Belum ada nama badan usaha"}
      </Link>
    ) : (
      "KlinikMu"
    );
  const result = (r: VendorActionRow) => (
    <StatusBadge tone={r.outcome === "success" ? "success" : "blocked"}>{r.outcome === "success" ? "Berhasil" : "Ditolak"}</StatusBadge>
  );

  return shell(
    <div className={s.page}>
      {head(true)}
      {tenantId ? (
        <div className={s.actions}>
          <p className={s.boxMuted}>Hanya catatan {all.find((r) => r.tenantName)?.tenantName ?? "satu klinik"}</p>
          <Link prefetch={false} href={keep({ tenant: null })} className={s.plain}>
            Semua klinik
          </Link>
          <Link prefetch={false} href={`/vendor/tenant/${tenantId}`} className={s.plain}>
            Buka Detail Klinik
          </Link>
        </div>
      ) : null}
      <section className={s.section} aria-labelledby="daftar">
        <div className={s.head}>
          <h2 id="daftar" className={s.sectionTitle}>{outcome === "denied" ? "Yang ditolak" : everything ? "Semua catatan" : "Perubahan dan penolakan"}</h2>
          <p className={s.help} data-count={rows.length}>
            {/* A cut list never reads as a total. */}
            {count.format(rows.length)} catatan · {period}
            {before ? " · catatan lebih lama" : more ? " · hanya yang terbaru, selebihnya di Lebih lama" : ""}
          </p>
        </div>
        <LinkTabs label="Yang ditampilkan" ariaCurrent="true" items={[{ label: "Perubahan dan penolakan", href: keep({ lihat: null, hasil: null }), active: !everything && outcome !== "denied" }, { label: "Ditolak saja", href: keep({ lihat: null, hasil: "ditolak" }), active: outcome === "denied" }, { label: "Semua, termasuk halaman dibuka", href: keep({ lihat: "semua", hasil: null }), active: everything && outcome !== "denied" }]} />
        {/* A plain GET form without `action`: it submits to this page (no Server Action on the vendor host). Two fields across on a
            phone (one at 200% text), one row where the page has 700 px. */}
        <form method="get" className="grid min-w-0 gap-3" aria-label="Saring catatan">
          {tenantId && <input type="hidden" name="tenant" value={tenantId} />}
          {everything && <input type="hidden" name="lihat" value="semua" />}
          {outcome && <input type="hidden" name="hasil" value={one(q.hasil)} />}
          <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,max(9.5rem,34%)),1fr))] items-end gap-3 @min-[43.75rem]/console:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
            <div className={s.field}>
              <label className={s.label} htmlFor="audit-dari">Dari tanggal (WIB)</label>
              <FormDatePicker id="audit-dari" name="dari" defaultValue={from ?? ""} aria-describedby="audit-bantu" />
            </div>
            <div className={s.field}>
              <label className={s.label} htmlFor="audit-sampai">Sampai tanggal (WIB)</label>
              <FormDatePicker id="audit-sampai" name="sampai" defaultValue={to ?? ""} aria-describedby="audit-bantu" />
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
              <label className={s.label} htmlFor="audit-orang">Pelaku</label>
              <NativeSelect id="audit-orang" name="orang" defaultValue={staffId ?? ""}>
                <option value="">Semua pelaku</option>
                {res.data.people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.left ? " (sudah keluar)" : ""}</option>)}
              </NativeSelect>
            </div>
            <div className={`${s.actions} col-span-full @min-[43.75rem]/console:col-span-1`}>
              <button type="submit" className={s.plain}>Terapkan</button>
              {filtered && (
                <Link prefetch={false} className={s.plain} href={tenantId ? `${HREF}?tenant=${tenantId}` : HREF}>
                  Hapus Filter
                </Link>
              )}
            </div>
          </div>
          <p className={s.help} id="audit-bantu">
            Kosongkan tanggal untuk semua waktu. Unduh CSV memakai saringan yang sama, selalu termasuk halaman dibuka, paling banyak 10.000 baris.
          </p>
        </form>
        {rows.length === 0 ? (
          <ListEmpty title={filtered ? "Tidak ada catatan untuk filter ini." : "Belum ada catatan."} filtered={filtered}>
            {reversed ? "Tanggal mulai lebih akhir dari tanggal selesai." : null}
          </ListEmpty>
        ) : (
          <>
            <div className={s.tableWrap} role="region" aria-label="Catatan aktivitas" tabIndex={0}>
              <table className={s.table}>
                <caption className="sr-only">Catatan aktivitas</caption>
                <thead>
                  <tr>
                    <th scope="col">Waktu</th>
                    <th scope="col">Aksi</th>
                    <th scope="col">Tentang</th>
                    <th scope="col">Pelaku</th>
                    <th scope="col">Klinik</th>
                    <th scope="col">Hasil</th>
                    {network && <th scope="col" className={`whitespace-nowrap ${AT.t4}`}>Alamat jaringan</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const [date, time] = when(r.at);
                    const why = reasonLabel(r.reasonCode);
                    return (
                      <tr key={r.id}>
                        <td className="whitespace-nowrap">
                          {date}
                          <p className={s.help}>{time}</p>
                        </td>
                        <th scope="row" className="min-w-40!">
                          {actionLabel(r.action)}
                          {why && <p className={s.help}>{why}</p>}
                          {r.clientIp && <UntilTier at="t4">{`Jaringan ${r.clientIp}`}</UntilTier>}
                        </th>
                        <td className="min-w-32 [overflow-wrap:anywhere]">{aboutText(r.about) ?? NOTHING}</td>
                        <td className="min-w-32">
                          {actorOf(r) ?? NOTHING}
                          {roleOf(r) && <p className={`${s.help} whitespace-nowrap`}>{roleOf(r)}</p>}
                        </td>
                        <td className="min-w-40">{clinic(r)}</td>
                        <td>{result(r)}</td>
                        {network && <td className={`whitespace-nowrap ${AT.t4}`}>{r.clientIp || NOTHING}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* Phone and narrow tablet: compact rows in one list, not one card per action. */}
            <ul className="grid min-w-0 divide-y divide-border rounded-[10px] border border-border bg-card @min-[50rem]/console:hidden" aria-label="Catatan aktivitas">
              {rows.map((r) => {
                const why = reasonLabel(r.reasonCode);
                return (
                  <li key={r.id} className="grid min-w-0 gap-1 p-3">
                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
                      <p className={s.cardTitle}>{actionLabel(r.action)}</p>
                      {result(r)}
                    </div>
                    {aboutText(r.about) && <p className="m-0 text-sm [overflow-wrap:anywhere]">{aboutText(r.about)}</p>}
                    <p className={s.help}>
                      {[when(r.at).join(", "), actorOf(r), roleOf(r)].filter(Boolean).join(" · ")}
                    </p>
                    {(r.tenantId || r.clientIp || why) && (
                      <p className={s.help}>
                        {why}
                        {why && (r.tenantId || r.clientIp) ? " · " : ""}
                        {r.tenantId && clinic(r, true)}
                        {r.clientIp ? `${r.tenantId ? " · " : ""}jaringan ${r.clientIp}` : ""}
                      </p>
                    )}
                  </li>
                );
              })}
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
      </section>
    </div>,
  );
}
