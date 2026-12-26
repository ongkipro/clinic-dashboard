// Konsol Vendor › Sesi Dukungan (UX-44, 19 §3; T-129 vendor UI subset). Read only: the list of support sessions; the data of a running one is ./[id] (VW-5). From the existing
// reader vendor_console_support_list (0046 / 0049) through listSessions (authority re-check, HYG-008b). Support and onboarding open it
// (19 §3); a platform owner and the auditor watch over it: the list with who opened each session, no form. Another vendor role gets the permission state and no reader is called.
// The reader also answers the session's free-text purpose, the operator's name and the end reason. This list shows none of them
// (PR-60): `projectRows` (model.ts) names the only fields that leave the reader's answer. HYG-AUDIT-2 G-03: Ajukan Sesi, and Perpanjang
// (once) / Akhiri on the caller's own sessions, through the existing entry points (open-session.tsx, session-actions.tsx; the database decides).
// Tenant names are tenant-controlled: rendered as React text (escaped, SEC-21).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../_lib/scene";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { listSessions } from "../../../modules/vendor/support/support";
import { call, type Caller, consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, tenantParam, WhenCell } from "../_lib/shell";
import { clinicNames, NO_NAME, openClinics, type TenantRow } from "../tenant/tenant-list";
import { projectRows, type Row } from "./model";
import { OpenSessionForm } from "./open-session";
import { AskOwner, SessionRowActions } from "./session-actions";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Sesi Dukungan" };

const HREF = "/vendor/sesi";
const TITLE = "Sesi Dukungan";
const LEAD = "Membuka data klinik untuk membantu, dengan izin dan dalam waktu terbatas. Klinik melihat setiap sesi dan setiap data yang dibaca.";
const WATCH = "Siapa membuka data klinik mana, berapa lama, dan berapa data yang dibaca. Tujuan sesi hanya dibaca klinik.";

const STATE: Record<Row["state"], { label: string; tone: StatusTone }> = {
  // Short on purpose: a badge does not wrap, and the longer wording overflowed the card at 390 px with 200 % text.
  pending_approval: { label: "Menunggu Owner", tone: "warning" },
  active: { label: "Aktif", tone: "success" },
  expired: { label: "Kedaluwarsa", tone: "neutral" },
  ended: { label: "Selesai", tone: "neutral" },
};

type Kind = { table: string; class: string };
type Read = { kind: "ok"; rows: Row[]; names: Map<string, string>; clinics: { id: string; name: string }[]; kinds: Kind[] } | { kind: "permission" } | { kind: "error" } | { kind: "not-found" };
const refused = (reason: string | undefined): Read => (reason === "role_not_held" ? { kind: "permission" } : { kind: "error" });

async function read(caller: Caller, tenantId: string | null, supervisor: boolean): Promise<Read> {
  try {
    const t = await call<{ rows: TenantRow[] }>("vendor_console_tenants", caller);
    if (!t.ok) return refused(t.reason);
    const names = clinicNames(t.data.rows);
    // A well-formed id that names no tenant is not found; it is never read as "all tenants".
    if (tenantId && !names.has(tenantId)) return { kind: "not-found" };
    const r = await listSessions(await vendorPool(), caller, tenantId);
    if (!r.ok) return refused(r.reason);
    const rows = projectRows(r.data.rows, supervisor);
    const kinds = Array.isArray(r.data.kinds) ? r.data.kinds : [];
    return rows ? { kind: "ok", rows, names, clinics: openClinics(t.data.rows), kinds } : { kind: "error" };
  } catch (e) {
    // The code only: a database error message can quote row values.
    console.error("vendor/sesi: read failed", (e as { code?: string }).code ?? "unknown");
    return { kind: "error" };
  }
}

const at = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const when = (iso: string) => `${at.format(new Date(iso))} WIB`;
const left = (iso: string) => Math.max(1, Math.ceil((Date.parse(iso) - Date.now()) / 60_000));
const deadline = (r: Row) => (r.endsAt ? `${when(r.endsAt)}${r.state === "active" ? `, sisa ${left(r.endsAt)} menit` : ""}` : r.state === "pending_approval" ? "Setelah disetujui" : "Belum ditetapkan");
const kinds = (n: number) => `${n} jenis data`;

function Sessions({ rows, names, label }: { rows: Row[]; names: Map<string, string>; label: string }) {
  const name = (r: Row) => names.get(r.tenantId) ?? NO_NAME;
  const clinic = (r: Row) => (
    <Link prefetch={false} className={s.cardLink} href={`${HREF}?tenant=${r.tenantId}`}>
      {name(r)}
    </Link>
  );
  // Only the opener extends (once, an active session) or ends (an open session); the database refuses anyone else.
  const actions = (r: Row) =>
    r.mine && (r.state === "active" || r.state === "pending_approval") ? (
      <div className="grid gap-2">
        {r.state === "pending_approval" ? <AskOwner clinic={name(r)} /> : <Link prefetch={false} href={`${HREF}/${r.id}`} className={s.primary}>Buka Data</Link>}
        <SessionRowActions sessionId={r.id} extended={r.extended || r.state !== "active"} />
      </div>
    ) : null;
  const watched = rows.some((r) => r.operator);
  const acts = rows.some((r) => actions(r) !== null);
  const badge = (r: Row) => <StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge>;
  return (
    <>
      <div className={s.tableWrap} role="region" aria-label={label} tabIndex={0}>
        <table className={s.table}>
          <caption className="sr-only">{label}</caption>
          <thead>
            <tr>
              <th scope="col">Klinik</th>
              <th scope="col">Status</th>
              {watched && <th scope="col">Dibuka oleh</th>}
              <th scope="col">Data yang dibuka</th>
              <th scope="col">Diajukan</th>
              <th scope="col">Batas waktu</th>
              {acts && <th scope="col"><span className="sr-only">Aksi</span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-session={r.id} data-state={r.state}>
                <th scope="row">
                  {clinic(r)}
                </th>
                <td>{badge(r)}</td>
                {watched && <td>{r.operator}</td>}
                <td>{kinds(r.kinds)}{r.state !== "pending_approval" && <p className={s.help}>{r.records} data dibaca</p>}</td>
                <td><WhenCell at={r.requestedAt} /></td>
                <td>{r.endsAt ? <><WhenCell at={r.endsAt} />{r.state === "active" && <p className={s.help}>{`sisa ${left(r.endsAt)} menit`}</p>}</> : deadline(r)}</td>
                {acts && <td>{actions(r)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className={s.cards} aria-label={label}>
        {rows.map((r) => (
          <li key={r.id} className={s.card} data-session={r.id} data-state={r.state}>
            <div className={s.rowHead}>
              <p className={s.cardTitle}>{clinic(r)}</p>
              <div className="shrink-0">{badge(r)}</div>
            </div>
            <dl className={s.pairs}>
              {r.operator && <div><dt>Dibuka oleh</dt><dd>{r.operator}</dd></div>}
              <div><dt>Data yang dibuka</dt><dd>{kinds(r.kinds)}{r.state !== "pending_approval" ? `, ${r.records} data dibaca` : ""}</dd></div>
              <div><dt>Diajukan</dt><dd>{when(r.requestedAt)}</dd></div>
              <div><dt>Batas waktu</dt><dd>{deadline(r)}</dd></div>
            </dl>
            {actions(r)}
          </li>
        ))}
      </ul>
    </>
  );
}

export default async function SesiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  const denied = () => shell(<PermissionState title={TITLE} href={HREF} art={<PintuKhususScene />} />);
  if (!mayOpen(gate.user.roles, HREF)) return denied();
  const tenant = tenantParam((await searchParams).tenant);
  if (tenant.kind === "invalid") notFound();
  const tenantId = tenant.kind === "tenant" ? tenant.id : null;
  const asks = gate.user.roles.some((x) => x === "support" || x === "onboarding");
  const watches = gate.user.roles.some((x) => x === "platform_owner" || x === "vendor_auditor");
  const r = await read(gate.caller, tenantId, watches);
  const head = <PageHead href={HREF} lead={asks ? LEAD : WATCH} />;
  if (r.kind === "not-found") notFound();
  if (r.kind === "permission") return denied();
  if (r.kind === "error") {
    return shell(
      <div className={s.page}>
        {head}
        <div className={s.box} role="alert">
          <p className={s.boxText}>Daftar sesi dukungan belum dapat dimuat.</p>
          <Link prefetch={false} href={tenantId ? `${HREF}?tenant=${tenantId}` : HREF} className={s.plain}>
            Coba Lagi
          </Link>
        </div>
      </div>,
    );
  }
  const isOpen = (x: Row) => x.state === "pending_approval" || x.state === "active";
  const open = r.rows.filter(isOpen), past = r.rows.filter((x) => !isOpen(x)); // what still runs comes before the form
  return shell(
    <div className={s.page}>
      {head}
      {tenantId && (
        <div className={s.actions}>
          <p className={s.boxMuted}>Klinik: {r.names.get(tenantId) ?? NO_NAME}</p>
          <Link prefetch={false} href={HREF} className={s.plain}>
            Semua klinik
          </Link>
          <Link prefetch={false} href={`/vendor/tenant/${tenantId}`} className={s.plain}>
            Buka Detail Klinik
          </Link>
        </div>
      )}
      {open.length > 0 && (
        <section className={s.section} aria-labelledby="berjalan">
          <h2 id="berjalan" className={s.sectionTitle}>Menunggu dan sedang berjalan</h2>
          <Sessions rows={open} names={r.names} label="Sesi yang menunggu dan sedang berjalan" />
        </section>
      )}
      {/* The list takes the page when it has rows; with none its place is beside the form. */}
      {(asks || r.rows.length === 0) && <div className={r.rows.length === 0 && asks ? s.columns : s.stack}>
        {asks && <section className={s.section}>
          <OpenSessionForm
            tenants={r.clinics}
            kinds={r.kinds}
            tenantId={tenantId}
          />
        </section>}
        {r.rows.length === 0 && <ListEmpty filtered={Boolean(tenantId)} title={tenantId ? "Tidak ada sesi dukungan untuk klinik ini." : "Belum ada sesi dukungan."} />}
      </div>}
      {past.length > 0 && (
        <section className={s.section} aria-labelledby="riwayat">
          <h2 id="riwayat" className={s.sectionTitle}>Sesi yang sudah berakhir</h2>
          <Sessions rows={past} names={r.names} label="Sesi yang sudah berakhir" />
        </section>
      )}
    </div>,
  );
}
