// Log Audit (UX-31, PR-51): read-only list, newest first, 50 entries per page with "Lebih lama" (keyset on seq).
// Filters by period, action, acting role, actor and object keep their values after "Terapkan"; a row links to its
// object and to its vendor support session. Rendered on the server per request; never cached (TEN-4).
import { CheckCircle2, OctagonAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { ROLE_LABEL } from "../../../components/shell/nav";
import { ListPage, RowList } from "../../../components/templates/templates";
import { Button, buttonVariants } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { FormDateRangePicker } from "../../../components/ui/form-date";
import { FormCombobox, FormSelect } from "../../../components/ui/form-select";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { AuditAction, AuditRow } from "../../../modules/audit/audit";
import { AUDIT_ACTIONS } from "../../../modules/audit/schema";
import { loadLog } from "./data";
import { ACTION_LABEL, OBJECT_HREF, OBJECT_LABEL, objectLabel, rowTitle } from "./labels";

export const metadata: Metadata = { title: "Log Audit — Clinic Dashboard", robots: { index: false, follow: false } };

type SP = Record<string, string | string[] | undefined>;
type Q = { aksi?: string; sebagai?: string; staf?: string; objek?: string; id?: string; sesi?: string; dari?: string; sampai?: string; sebelum?: string };

const PAGE = 50; // the module's default page size
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const field = "grid min-w-0 content-start gap-1.5";
const label = "text-sm font-medium text-foreground";
const stamp = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Jakarta" });
const when = (iso: string | Date) => `${stamp.format(new Date(iso))} WIB`;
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

function Entry({ r, names }: { r: AuditRow; names: Map<string, string> }) {
  const name = r.staffId ? names.get(r.staffId) : undefined;
  const as = r.actingRole ? role(r.actingRole) : null;
  const actor = name ? `${name}${as ? ` · sebagai ${as}` : ""}` : as ? `Sebagai ${as}` : "Layanan sistem";
  const target = r.objectId && OBJECT_HREF[r.objectKind] ? `${OBJECT_HREF[r.objectKind]}${r.objectId}` : null;
  return (
    <li className="grid min-w-0 gap-1 px-4 py-3">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{rowTitle(r)}</span>
          {r.action === "break_glass" && <StatusBadge tone="danger">Darurat</StatusBadge>}
          {r.outcome !== "success" && <StatusBadge tone="warning">{r.outcome === "denied" ? "Ditolak" : "Gagal"}</StatusBadge>}
        </span>
        <time dateTime={r.at} className="text-xs tabular-nums text-muted-foreground">{when(r.at)}</time>
      </div>
      <p className={muted}>{actor}</p>
      <p className={muted}>
        {objectLabel(r.objectKind)}
        {target && <> · <Link href={target} className="font-medium text-[var(--tint)]">Buka</Link></>}
        {r.vendorSessionId && <> · <Link href={`/audit?sesi=${r.vendorSessionId}`} className="font-medium text-[var(--tint)]">Sesi dukungan vendor</Link></>}
        <span className="tabular-nums"> · #{r.seq}</span>
      </p>
      {r.reason && <p className="m-0 text-sm [overflow-wrap:anywhere]">Alasan: {r.reason}</p>}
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
  if (d.kind === "forbidden") return <ListPage as="section" title="Log Audit" state={{ kind: "permission", object: "log audit" }} />;
  const masked = d.actingRole === "auditor";
  const names = new Map(d.staff.map((s) => [s.id, s.name]));
  const filtered = !!(q.aksi || q.sebagai || q.staf || q.objek || (q.id && !masked) || q.sesi || q.dari || q.sampai);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const last = d.rows.at(-1);
  const objects = Object.entries(OBJECT_LABEL).sort(([, a], [, b]) => a.localeCompare(b, "id"));
  return (
    <ListPage as="section" title="Log Audit" state={{ kind: "rows" }}>
      <p className="m-0 text-sm text-muted-foreground">Akses rekam medis, akses darurat, persetujuan, koreksi uang serta perubahan data dan pengaturan.</p>
      <form method="get" action="/audit" aria-label="Filter log audit" className="@container grid min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
        {q.id && !masked && <input type="hidden" name="id" value={q.id} />}
        {q.sesi && <input type="hidden" name="sesi" value={q.sesi} />}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-end gap-3 @min-[40em]:grid-cols-2 @min-[64em]:grid-cols-3">
          <div className={field}>
            <label className={label} htmlFor="periode">Periode</label>
            <FormDateRangePicker id="periode" defaultFrom={q.dari ?? ""} defaultTo={q.sampai ?? ""} max={today} />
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
              <label className={label} htmlFor="staf">Aktor</label>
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
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary">Terapkan</Button>
            {filtered && <Link href="/audit" className={buttonVariants({ variant: "plain" })}>Hapus Filter</Link>}
          </div>
        </div>
      </form>
      {(q.sesi || (q.id && !masked)) && (
        <p className={muted}>
          {q.sesi ? "Hanya entri dari satu sesi dukungan vendor." : `Hanya entri untuk satu objek${q.objek ? ` (${objectLabel(q.objek)})` : ""}.`}{" "}
          <Link href={href(q, { id: undefined, sesi: undefined, sebelum: undefined })} className="font-medium text-[var(--tint)]">Tampilkan semua</Link>
        </p>
      )}
      {d.chainBrokenAt === null ? (
        <p role="status" className="m-0 flex items-start gap-2 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">
          <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>Rantai log utuh. Tidak ada entri yang berubah sejak dicatat · diperiksa {when(new Date())}</span>
        </p>
      ) : (
        <p role="alert" className="m-0 flex items-start gap-2 rounded-lg border border-destructive/30 bg-danger-soft px-3 py-2 text-sm font-medium text-destructive">
          <OctagonAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>Rantai log rusak mulai entri #{d.chainBrokenAt}. Hubungi penanggung jawab keamanan.</span>
        </p>
      )}
      {masked && <p className={muted}>Tampilan auditor: alasan dan rujukan objek disembunyikan.</p>}
      {d.rows.length === 0 ? (
        <Card role="status" className="gap-3 p-4">
          <p className="m-0 text-sm text-muted-foreground">
            {q.sebelum ? "Tidak ada entri yang lebih lama untuk filter ini." : filtered ? "Tidak ada entri log untuk filter ini." : "Belum ada entri log audit."}
          </p>
          {(q.sebelum || filtered) && (
            <div>
              <Link href={q.sebelum ? href(q, { sebelum: undefined }) : "/audit"} className={buttonVariants({ variant: "outline", size: "sm" })}>
                {q.sebelum ? "Kembali ke Terbaru" : "Hapus Filter"}
              </Link>
            </div>
          )}
        </Card>
      ) : (
        <>
          <RowList label="Entri log audit">
            {d.rows.map((r) => <Entry key={r.id} r={r} names={names} />)}
          </RowList>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <p className={muted}>{q.sebelum ? `${d.rows.length} entri sebelum #${q.sebelum}` : `${d.rows.length} entri terbaru`}</p>
            <div className="flex flex-wrap gap-2">
              {q.sebelum && <Link href={href(q, { sebelum: undefined })} className={buttonVariants({ variant: "outline", size: "sm" })}>Terbaru</Link>}
              {d.rows.length === PAGE && last && (
                <Link href={href(q, { sebelum: String(last.seq) })} className={buttonVariants({ variant: "outline", size: "sm" })}>Lebih lama</Link>
              )}
            </div>
          </div>
        </>
      )}
    </ListPage>
  );
}

export default function AuditPageView({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={6} label="Memuat log audit" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
