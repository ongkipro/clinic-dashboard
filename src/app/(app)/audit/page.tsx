// Log Audit (UX-31, PR-51): read-only list, newest first, 50 entries per page with "Lebih lama" (keyset on seq).
// Filters by period, action, acting role, staff member and object keep their values after "Terapkan"; a row links to its
// object (where the reader may open it) and to its vendor support session. Rendered on the server per request; never cached (TEN-4).
import { cn } from "cn";
import { CheckCircle2, OctagonAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { ROLE_LABEL } from "../../../components/shell/nav";
import { splitName } from "../../../components/shell/sidebar";
import { type DataColumn, Pager, UntilTier } from "../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../components/templates/list-toolbar";
import { ItemCell, PersonCell } from "../../../components/templates/person";
import { TableOrRows } from "../../../components/templates/rows";
import { ListPage } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { whole } from "../../../components/templates/whole";
import { FormDateRangePicker } from "../../../components/ui/form-date-range";
import { FormCombobox, FormSelect } from "../../../components/ui/form-select";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { AuditAction, AuditRow } from "../../../modules/audit/audit";
import { AUDIT_ACTIONS } from "../../../modules/audit/schema";
import { loadLog } from "./data";
import { collapseReads } from "./collapse";
import { ACTION_LABEL, actorRole, OBJECT_LABEL, objectHref, objectLabel, rowObject, rowTitle } from "./labels";

export const metadata: Metadata = { title: "Log Audit", robots: { index: false, follow: false } };

type SP = Record<string, string | string[] | undefined>;
type Q = { aksi?: string; sebagai?: string; staf?: string; objek?: string; id?: string; sesi?: string; dari?: string; sampai?: string; sebelum?: string };

const PAGE = 50; // the module's default page size
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const field = "grid min-w-0 content-start gap-1.5";
const label = "text-sm font-medium text-foreground";
const stamp = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Jakarta" });
const when = (iso: string | Date) => `${stamp.format(new Date(iso))} WIB`;
const dayText = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const role = (r: string) => ROLE_LABEL[r as Role] ?? r;

function dayStart(v?: string): Date | undefined {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const d = new Date(`${v}T00:00:00+07:00`);
  return Number.isNaN(d.getTime()) ? undefined : d; // e.g. 2026-13-45
}

// Only well-formed values reach the reader; anything else is dropped (never a refusal).
function parse(sp: SP): Q {
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
  };
  const uuid = (k: string) => (UUID.test(one(k) ?? "") ? one(k) : undefined);
  const date = (k: string) => (dayStart(one(k)) ? one(k) : undefined);
  const aksi = one("aksi");
  const sebagai = one("sebagai");
  const objek = one("objek");
  const sebelum = one("sebelum");
  return {
    aksi: aksi && (AUDIT_ACTIONS as readonly string[]).includes(aksi) ? aksi : undefined,
    sebagai: sebagai && sebagai in ROLE_LABEL ? sebagai : undefined,
    staf: uuid("staf"),
    objek: objek && /^[a-z][a-z_]{1,40}$/.test(objek) ? objek : undefined,
    id: uuid("id"),
    sesi: uuid("sesi"),
    dari: date("dari"),
    sampai: date("sampai"),
    sebelum: sebelum && /^\d{1,15}$/.test(sebelum) && Number(sebelum) > 0 ? sebelum : undefined,
  };
}
function href(q: Q, patch: Partial<Q> = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...q, ...patch })) if (v) p.set(k, v);
  const s = p.toString();
  return `/audit${s ? `?${s}` : ""}`;
}

type Entry = { r: AuditRow; name?: string; href: string | null; times?: number; since?: string }; // times > 1: collapse.ts

// `cell`: in the table, where the reason has a column of its own on a wide page.
function What({ r, cell, times = 1, since }: Entry & { cell?: boolean }) {
  const reason = r.reason && <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">Alasan: {r.reason}</span>;
  return (
    <span className="grid min-w-0 gap-1">
      <span className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{rowTitle(r)}</span>
        {r.action === "break_glass" && <StatusBadge tone="danger">Darurat</StatusBadge>}
        {r.outcome !== "success" && <StatusBadge tone="warning">{r.outcome === "denied" ? "Ditolak" : "Gagal"}</StatusBadge>}
      </span>
      {times > 1 && since && <span className={muted}>{whole(`${times} kali sejak ${when(since)}`)}</span>}
      {cell && reason ? <UntilTier at="t5">{reason}</UntilTier> : reason}
    </span>
  );
}
const VendorSession = ({ r }: Entry) => r.vendorSessionId && (
  <Link href={`/audit?sesi=${r.vendorSessionId}`} prefetch={false} className="inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center text-xs text-muted-foreground underline underline-offset-2">Sesi dukungan KlinikMu</Link>
);
const Time = ({ r }: Entry) => <time dateTime={r.at} className="tabular-nums">{whole(when(r.at))}</time>;
const who = ({ r, name }: Entry) => name ?? actorRole(r.actingRole) ?? "Layanan sistem";

const COLUMNS: [DataColumn<Entry>, ...DataColumn<Entry>[]] = [
  { id: "kejadian", label: "Kejadian", fill: true, cell: (e) => <What {...e} cell /> },
  { id: "staf", label: "Staf", cell: (e) => {
    const as = actorRole(e.r.actingRole) ?? undefined;
    return e.name ? <PersonCell name={e.name} staffId={e.r.staffId} role={as} detail={as} /> : <ItemCell name={who(e)} />;
  } },
  { id: "objek", label: "Objek", cell: (e) => <span className="block min-w-0"><ItemCell name={rowObject(e.r)} href={e.href ?? undefined} /><VendorSession {...e} /></span> },
  { id: "alasan", label: "Alasan", at: "t5", cell: (e) => e.r.reason && <span className="[overflow-wrap:anywhere]">{e.r.reason}</span> },
  { id: "waktu", label: "Waktu", cell: (e) => <span className="grid min-w-0 whitespace-nowrap"><Time {...e} /><span className={`${muted} tabular-nums`}>#{e.r.seq}</span></span> },
];

// The same entry on a phone or with enlarged text: three short lines instead of a table row.
function CompactEntry(e: Entry) {
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-[16px] py-3">
      <span className="grid min-w-0 flex-[1_1_12rem] gap-1">
        <What {...e} />
        <span className={muted}>{[splitName(who(e), actorRole(e.r.actingRole) ?? "")[0], e.name ? actorRole(e.r.actingRole) : null, rowObject(e.r)].filter(Boolean).join(" · ")}</span>
        <span className={muted}><Time {...e} /><span className="tabular-nums"> · #{e.r.seq}</span></span>
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-3">
        {e.href && <Link href={e.href} prefetch={false} aria-label={`Buka ${rowObject(e.r)}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Buka</Link>}
        <VendorSession {...e} />
      </span>
    </li>
  );
}

async function Body({ searchParams }: { searchParams: Promise<SP> }) {
  const q = parse(await searchParams);
  const d = await loadLog({
    staffId: q.staf,
    actingRole: q.sebagai,
    action: q.aksi as AuditAction | undefined,
    objectKind: q.objek,
    objectId: q.id,
    vendorSessionId: q.sesi,
    from: dayStart(q.dari),
    to: (() => {
      const e = dayStart(q.sampai);
      return e ? new Date(e.getTime() + 86_400_000) : undefined;
    })(),
    beforeSeq: q.sebelum ? Number(q.sebelum) : undefined,
  });
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Log Audit" state={{ kind: "permission", object: "log audit", page: "/audit", role: d.role }} />;
  const masked = d.actingRole === "auditor";
  const names = new Map(d.staff.map((s) => [s.id, s.name]));
  const without = (patch: Partial<Q>) => href(q, { ...patch, sebelum: undefined });
  const applied: AppliedFilter[] = [];
  if (q.dari || q.sampai) applied.push({ label: `Periode: ${q.dari ? dayText(q.dari) : "awal"} – ${q.sampai ? dayText(q.sampai) : "sekarang"}`, clearHref: without({ dari: undefined, sampai: undefined }) });
  if (q.aksi) applied.push({ label: `Aksi: ${ACTION_LABEL[q.aksi as AuditAction]}`, clearHref: without({ aksi: undefined }) });
  if (q.sebagai) applied.push({ label: `Peran pelaku: ${role(q.sebagai)}`, clearHref: without({ sebagai: undefined }) });
  if (q.staf) applied.push({ label: `Staf: ${names.get(q.staf) ?? "staf lain"}`, clearHref: without({ staf: undefined }) });
  if (q.objek) applied.push({ label: `Objek: ${objectLabel(q.objek)}`, clearHref: without({ objek: undefined }) });
  if (q.id && !masked) applied.push({ label: "Hanya satu objek", clearHref: without({ id: undefined }) });
  if (q.sesi) applied.push({ label: "Hanya satu sesi dukungan KlinikMu", clearHref: without({ sesi: undefined }) });
  const filtered = applied.length > 0;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const last = d.rows.at(-1);
  const entries = collapseReads(d.rows).map(({ r, ...x }): Entry => ({ r, ...x, name: r.staffId ? names.get(r.staffId) : undefined, href: objectHref(r.objectKind, r.objectId, d.actingRole) }));
  const objects = Object.entries(OBJECT_LABEL).sort(([, a], [, b]) => a.localeCompare(b, "id"));
  return (
    <>
    {d.chainBrokenAt !== null && (
      <p role="alert" className="m-0 flex items-start gap-2 rounded-lg border border-destructive/30 bg-danger-soft px-3 py-2 text-sm font-medium text-destructive">
        <OctagonAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>Log audit tidak utuh mulai catatan #{d.chainBrokenAt}. Segera beri tahu Owner dan hubungi KlinikMu.</span>
      </p>
    )}
    <ListPage
      as="section"
      title="Log Audit"
      subtitle="Siapa membuka atau mengubah data, dan kapan."
      toolbar={
        <form method="get" action="/audit" aria-label="Filter log audit" className={FILTER_FORM}>
          {q.id && !masked && <input type="hidden" name="id" value={q.id} />}
          {q.sesi && <input type="hidden" name="sesi" value={q.sesi} />}
          <FilterFields applied={applied} resetHref={d.rows.length > 0 || q.sebelum ? "/audit" : undefined}>
            <div className={field}>
              <label className={label} htmlFor="periode">Periode</label>
              <FormDateRangePicker id="periode" defaultFrom={q.dari ?? ""} defaultTo={q.sampai ?? ""} max={today} maxDays={null} />
            </div>
            <div className={field}>
              <label className={label} htmlFor="aksi">Aksi</label>
              <FormCombobox id="aksi" name="aksi" defaultValue={q.aksi ?? ""} searchPlaceholder="Cari aksi audit…">
                <option value="">Semua aksi</option>
                {AUDIT_ACTIONS.map((a) => <option key={a} value={a}>{ACTION_LABEL[a]}</option>)}
              </FormCombobox>
            </div>
            <div className={field}>
              <label className={label} htmlFor="sebagai">Peran pelaku</label>
              <FormSelect id="sebagai" name="sebagai" defaultValue={q.sebagai ?? ""}>
                <option value="">Semua peran</option>
                {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </FormSelect>
            </div>
            {d.staff.length > 1 && (
              <div className={field}>
                <label className={label} htmlFor="staf">Staf</label>
                <FormCombobox id="staf" name="staf" defaultValue={q.staf ?? ""} searchPlaceholder="Cari nama staf…">
                  <option value="">Semua staf</option>
                  {d.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </FormCombobox>
              </div>
            )}
            <div className={field}>
              <label className={label} htmlFor="objek">Objek</label>
              <FormCombobox id="objek" name="objek" defaultValue={q.objek ?? ""} searchPlaceholder="Cari jenis objek…">
                <option value="">Semua objek</option>
                {objects.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </FormCombobox>
            </div>
          </FilterFields>
        </form>
      }
      state={
        d.rows.length > 0 ? { kind: "rows" }
        : q.sebelum ? { kind: "empty", message: "Tidak ada catatan yang lebih lama untuk filter ini.", action: "Kembali ke Terbaru", actionHref: href(q, { sebelum: undefined }) }
        : filtered ? { kind: "filtered-empty", message: "Tidak ada catatan untuk filter ini.", clearHref: "/audit" }
        : { kind: "empty", message: "Belum ada catatan di log audit." }
      }
    >
      {d.chainBrokenAt === null && (
        <p role="status" className="m-0 flex items-start gap-1.5 text-xs text-muted-foreground">
          <CheckCircle2 aria-hidden="true" className="mt-px size-3.5 shrink-0 text-success" />
          <span>Log utuh: tidak ada catatan yang berubah sejak disimpan · diperiksa {whole(when(new Date()))}</span>
        </p>
      )}
      {masked && <p className={muted}>Tampilan auditor: alasan dan rujukan objek disembunyikan.</p>}
      <TableOrRows label="Catatan log audit" columns={COLUMNS.filter((c) => c.id !== "alasan" || d.rows.some((r) => r.reason)) as typeof COLUMNS} rows={entries} rowKey={(e) => e.r.id} row={(e) => <CompactEntry key={e.r.id} {...e} />} />
      <Pager
        text={q.sebelum ? `${d.rows.length} catatan sebelum #${q.sebelum}` : `${d.rows.length} catatan terbaru${entries.length < d.rows.length ? `, digabung dalam ${entries.length} baris` : ""}`}
        newestHref={q.sebelum ? href(q, { sebelum: undefined }) : undefined}
        olderHref={d.rows.length === PAGE && last ? href(q, { sebelum: String(last.seq) }) : undefined}
      />
    </ListPage>
    </>
  );
}

export default function AuditPageView({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={6} label="Memuat log audit" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
