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
import { type DataColumn, Pager, UntilTier } from "../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../components/templates/list-toolbar";
import { TableOrRows } from "../../../components/templates/rows";
import { TablePart } from "../../../components/templates/table-part";
import { buttonVariants } from "../../../components/ui/button";
import { FormDateRangePicker } from "../../../components/ui/form-date-range";
import { FIELD_HINT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { NativeSelect } from "../../../components/ui/native-select";
import { Notice } from "../../../components/ui/notice";
import { StatusBadge } from "../../../components/ui/status-badge";
import { aboutText } from "../../../modules/vendor/console/about";
import { listVendorActions, type VendorActionRow } from "../../../modules/vendor/console/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, tenantParam, VENDOR_ROLE_LABEL, VENDOR_ROLES } from "../_lib/shell";
import { AuditExportForm } from "./actions";
import { actionLabel, reasonLabel, roleLabel } from "./labels";
import { NO_NAME } from "../../../modules/vendor/home/labels";

export const metadata: Metadata = { title: "Catatan Aktivitas" };

const HREF = "/vendor/audit";
const LINK = `${buttonVariants({ variant: "outline" })} no-underline`;
const FIELD = "grid min-w-0 content-start gap-1.5";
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
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        {head(false)}
        <Notice tone="danger" data-state="error" action={<Link prefetch={false} href={tenantId ? `${HREF}?tenant=${tenantId}` : HREF} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Coba Lagi</Link>}>Catatan aktivitas belum bisa dimuat.</Notice>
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
      <Link prefetch={false} className={`text-primary no-underline [overflow-wrap:anywhere] hover:underline ${tall ? "relative after:absolute after:inset-x-0 after:-inset-y-3.5" : "pointer-coarse:inline-flex pointer-coarse:min-h-[var(--target)] pointer-coarse:items-center"}`} href={`${HREF}?tenant=${r.tenantId}`}>
        {r.tenantName ?? NO_NAME}
      </Link>
    ) : (
      "KlinikMu"
    );
  const result = (r: VendorActionRow) => (
    <StatusBadge tone={r.outcome === "success" ? "success" : "blocked"}>{r.outcome === "success" ? "Berhasil" : "Ditolak"}</StatusBadge>
  );

  const applied: AppliedFilter[] = [];
  if (from || to) applied.push({ label: `Periode: ${period}`, clearHref: keep({ dari: null, sampai: null }) });
  if (role) applied.push({ label: `Peran: ${VENDOR_ROLE_LABEL[role]}`, clearHref: keep({ peran: null }) });
  if (staffId) applied.push({ label: `Pelaku: ${res.data.people.find((p) => p.id === staffId)?.name ?? "orang lain"}`, clearHref: keep({ orang: null }) });
  const columns = ([
    // no <p> in the first cell: the table's own narrow list draws it inside one. Not "aksi": that id is the column of buttons.
    { id: "tindakan", label: "Aksi", cell: (r) => (
      <>
        {actionLabel(r.action)}
        {reasonLabel(r.reasonCode) && <span className={`${FIELD_HINT} block font-normal`}>{reasonLabel(r.reasonCode)}</span>}
        {r.clientIp && <UntilTier at="t4">{`Jaringan ${r.clientIp}`}</UntilTier>}
      </>
    ) },
    { id: "waktu", label: "Waktu", cell: (r) => <span className="whitespace-nowrap">{when(r.at)[0]}<span className="block text-xs text-muted-foreground">{when(r.at)[1]}</span></span> },
    { id: "tentang", label: "Tentang", fill: true, cell: (r) => aboutText(r.about) ?? NOTHING },
    { id: "pelaku", label: "Pelaku", cell: (r) => <>{actorOf(r) ?? NOTHING}{roleOf(r) && <p className={`${FIELD_HINT} whitespace-nowrap`}>{roleOf(r)}</p>}</> },
    { id: "klinik", label: "Klinik", cell: (r) => clinic(r) },
    { id: "hasil", label: "Hasil", cell: result },
    network && { id: "jaringan", label: "Alamat jaringan", at: "t4", cell: (r) => <span className="whitespace-nowrap">{r.clientIp || NOTHING}</span> },
  ] satisfies (DataColumn<VendorActionRow> | false)[]).filter((c) => c !== false) as [DataColumn<VendorActionRow>, ...DataColumn<VendorActionRow>[]];
  // Phone and narrow tablet: compact rows in one list, not one card per action.
  const compact = (r: VendorActionRow) => {
    const why = reasonLabel(r.reasonCode);
    return (
      <li key={r.id} className="grid min-w-0 gap-1 px-[16px] py-3">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <p className="m-0 min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{actionLabel(r.action)}</p>
          {result(r)}
        </div>
        {aboutText(r.about) && <p className="m-0 text-sm [overflow-wrap:anywhere]">{aboutText(r.about)}</p>}
        <p className={FIELD_HINT}>{[when(r.at).join(", "), actorOf(r), roleOf(r)].filter(Boolean).join(" · ")}</p>
        {(r.tenantId || r.clientIp || why) && (
          <p className={FIELD_HINT}>
            {why}
            {why && (r.tenantId || r.clientIp) ? " · " : ""}
            {r.tenantId && clinic(r, true)}
            {r.clientIp ? `${r.tenantId ? " · " : ""}jaringan ${r.clientIp}` : ""}
          </p>
        )}
      </li>
    );
  };

  return shell(
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {head(true)}
      {tenantId ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p className="m-0 mr-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">Hanya catatan {all.find((r) => r.tenantName)?.tenantName ?? "satu klinik"}</p>
          <Link prefetch={false} href={keep({ tenant: null })} className={LINK}>Semua klinik</Link>
          <Link prefetch={false} href={`/vendor/tenant/${tenantId}`} className={LINK}>Buka Detail Klinik</Link>
        </div>
      ) : null}
      <div data-slot="list-toolbar" className="flex min-w-0 flex-wrap items-center gap-2">
        <LinkTabs label="Yang ditampilkan" ariaCurrent="true" items={[{ label: "Perubahan dan penolakan", href: keep({ lihat: null, hasil: null }), active: !everything && outcome !== "denied" }, { label: "Ditolak saja", href: keep({ lihat: null, hasil: "ditolak" }), active: outcome === "denied" }, { label: "Semua, termasuk halaman dibuka", href: keep({ lihat: "semua", hasil: null }), active: everything && outcome !== "denied" }]} />
        {/* A plain GET form without `action`: it submits to this page (no Server Action on the vendor host). */}
        <form method="get" className={FILTER_FORM} aria-label="Saring catatan">
          {tenantId && <input type="hidden" name="tenant" value={tenantId} />}
          {everything && <input type="hidden" name="lihat" value="semua" />}
          {outcome && <input type="hidden" name="hasil" value={one(q.hasil)} />}
          <FilterFields applied={applied} resetHref={tenantId ? `${HREF}?tenant=${tenantId}` : HREF}>
            <div className={FIELD}>
              <label className={FIELD_LABEL} htmlFor="audit-periode">Periode (WIB)</label>
              {/* openEnd: from a day until now, as an empty "sampai" always meant here */}
              <FormDateRangePicker typed presets openEnd id="audit-periode" defaultFrom={from ?? ""} defaultTo={to ?? ""} aria-describedby="audit-bantu" />
            </div>
            <div className={FIELD}>
              <label className={FIELD_LABEL} htmlFor="audit-peran">Peran</label>
              <NativeSelect id="audit-peran" name="peran" defaultValue={role ?? ""}>
                <option value="">Semua peran</option>
                {VENDOR_ROLES.map((r) => (
                  <option key={r} value={r}>{VENDOR_ROLE_LABEL[r]}</option>
                ))}
              </NativeSelect>
            </div>
            <div className={FIELD}>
              <label className={FIELD_LABEL} htmlFor="audit-orang">Pelaku</label>
              <NativeSelect id="audit-orang" name="orang" defaultValue={staffId ?? ""}>
                <option value="">Semua pelaku</option>
                {res.data.people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.left ? " (sudah keluar)" : ""}</option>)}
              </NativeSelect>
            </div>
          </FilterFields>
        </form>
      </div>
      <p className={FIELD_HINT} id="audit-bantu">
        Kosongkan tanggal untuk semua waktu. Unduh CSV memakai saringan yang sama, selalu termasuk halaman dibuka, paling banyak 10.000 baris.
      </p>
      <TablePart id="daftar" className="[&_[data-state$=empty]]:border-0" title={outcome === "denied" ? "Yang ditolak" : everything ? "Semua catatan" : "Perubahan dan penolakan"}
        // A cut list never reads as a total.
        description={<span data-count={rows.length}>{count.format(rows.length)} catatan · {period}{before ? " · catatan lebih lama" : more ? " · hanya yang terbaru, selebihnya di Lebih lama" : ""}</span>}>
        {rows.length === 0 ? (
          <ListEmpty title={filtered ? "Tidak ada catatan untuk filter ini." : "Belum ada catatan."} filtered={filtered}>
            {reversed ? "Tanggal mulai lebih akhir dari tanggal selesai." : null}
          </ListEmpty>
        ) : <TableOrRows label="Catatan aktivitas" columns={columns} rows={rows} rowKey={(r) => r.id} row={compact} />}
        <Pager prefetch={false} newestHref={before ? keep({}) : undefined} olderHref={more && last ? keep({ sebelum: last, lewati: String(nextSkip) }) : undefined} />
      </TablePart>
    </div>,
  );
}
