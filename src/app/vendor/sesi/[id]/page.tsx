// Konsol Vendor › Sesi Dukungan › the data of one running session (VW-5, UX-44, PR-53, PR-60). Read only: the kinds of data the session was approved for and
// that have a view (modules/vendor/support/view.ts). The database admits only the person who opened the session, only while it runs, and writes every
// opening and every row into the clinic's own list of vendor access.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { SETTING_BY_KEY } from "../../../../modules/settings/registry";
import { formatValue, type Value } from "../../../../modules/settings/spec";
import { SUPPORT_KIND_LABEL } from "../../../../modules/vendor/support/labels";
import { listSessions, type SessionRow } from "../../../../modules/vendor/support/support";
import { type Cell, LIMIT, readApproved, type Shown, SupportBindError, viewable } from "../../../../modules/vendor/support/view";
import { PintuKhususScene } from "../../_lib/scene";
import { consoleGate, operatorPool, vendorPool } from "../../_lib/server";
import { ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen, whenWib } from "../../_lib/shell";
import s from "../../_lib/console.module.css";
import { cellText } from "./words";

export const metadata: Metadata = { title: "Data Sesi Dukungan" };
const HREF = "/vendor/sesi";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kindName = (table: string) => SUPPORT_KIND_LABEL[table.replace(/^public\./, "")] ?? table;
const WHY: Record<string, string> = {
  awaiting_owner: "Sesi ini masih menunggu persetujuan Owner klinik. Datanya bisa dibuka setelah disetujui.",
  not_active: "Sesi ini sudah berakhir, jadi datanya tidak bisa dibuka lagi. Ajukan sesi baru bila masih diperlukan.",
  not_opener: "Data hanya bisa dibuka oleh orang yang mengajukan sesi ini.",
  none: "Data sesi belum bisa dimuat. Coba lagi.",
  off: "Membuka data klinik belum diatur di server ini.",
};

/** A setting by its name and in the words of the settings page; everything else as it stands. */
function settingRow(r: Record<string, Cell>): Record<string, Cell> {
  const def = SETTING_BY_KEY.get(String(r.kunci));
  if (!def) return r;
  try {
    return { ...r, kunci: def.label, nilai: "spec" in def ? formatValue(def.spec, JSON.parse(String(r.nilai)) as Value) : r.nilai };
  } catch {
    return { ...r, kunci: def.label };
  }
}

function Kind({ v }: { v: Shown }) {
  const title = kindName(v.table);
  const rows = v.table.endsWith("setting_versions") ? v.rows.map(settingRow) : v.rows;
  return (
    <section className={s.section} aria-labelledby={`d-${v.table}`}>
      <h2 id={`d-${v.table}`} className={s.sectionTitle}>{title}</h2>
      {rows.length === 0 ? <div className={s.box}><p className={s.boxMuted}>Klinik belum punya data ini.</p></div> : (
        <>
          <div className={s.tableWrap} role="region" aria-label={title} tabIndex={0}>
            <table className={s.table}>
              <caption className="sr-only">{title}</caption>
              <thead><tr>{v.columns.map(([k, label]) => <th key={k} scope="col">{label}</th>)}</tr></thead>
              <tbody>{rows.map((r, i) => <tr key={i}>{v.columns.map(([k]) => <td key={k}>{cellText(k, r[k])}</td>)}</tr>)}</tbody>
            </table>
          </div>
          <ul className={s.cards} aria-label={title}>
            {rows.map((r, i) => (
              <li key={i} className={s.card}>
                <p className={s.cardTitle}>{cellText(v.columns[0][0], r[v.columns[0][0]])}</p>
                <dl className={s.pairs}>{v.columns.slice(1).map(([k, label]) => <div key={k}><dt>{label}</dt><dd>{cellText(k, r[k])}</dd></div>)}</dl>
              </li>
            ))}
          </ul>
        </>
      )}
      {v.more && <p className={s.help}>Menampilkan {LIMIT} data pertama.</p>}
    </section>
  );
}

export default async function SesiDataPage({ params }: { params: Promise<{ id: string }> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const { user, caller } = gate;
  const shell = (body: React.ReactNode) => <ConsoleShell user={user} current={HREF} leaf="Data sesi">{body}</ConsoleShell>;
  // the roles that open a session; an owner or auditor watches the list, never the data
  if (!mayOpen(user.roles, HREF) || !user.roles.some((r) => r === "support" || r === "onboarding")) return shell(<PermissionState title="Data Sesi Dukungan" art={<PintuKhususScene />} />);
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  let session: SessionRow | undefined;
  let shown: Shown[] = [];
  let why: string | undefined;
  try {
    const l = await listSessions(await vendorPool(), caller, null);
    if (!l.ok) why = WHY.none;
    else {
      session = l.data.rows.find((r) => r.id === id);
      if (session) {
        const operator = operatorPool();
        // the database answers for a session that waits, has ended or is another person's; the clinic sees that attempt too
        if (operator) shown = await readApproved(await vendorPool(), await operator, caller, id, session.scope);
        else why = WHY.off;
      }
    }
  } catch (e) {
    why = e instanceof SupportBindError ? (WHY[e.reason] ?? WHY.none) : WHY.none;
    if (!(e instanceof SupportBindError)) console.error("vendor/sesi/id: read failed", (e as { code?: string }).code ?? "unknown");
  }
  if (!session && !why) notFound();
  const rest = session ? session.scope.filter((t) => !viewable(t)) : [];
  const back = <Link prefetch={false} href={HREF} className={s.plain}>Kembali ke Sesi Dukungan</Link>;
  const head = (
    <PageHead href={HREF} title={session?.tenant_name ?? "Data Sesi Dukungan"} actions={back}
      lead={why ? undefined : <>Hanya untuk dibaca. Setiap kali halaman ini dibuka, klinik melihatnya.{session?.ends_at && <> Sesi berakhir {whenWib(session.ends_at)}.</>}</>} />
  );
  return shell(
    <div className={s.page}>
      {head}
      {why ? <div className={s.box} role="status"><p className={s.boxText}>{why}</p></div> : shown.map((v) => <Kind key={v.table} v={v} />)}
      {!why && rest.length > 0 && (
        <div className={s.box}><p className={s.boxMuted}>Disetujui, tetapi belum bisa ditampilkan di sini: {rest.map(kindName).join(", ")}.</p></div>
      )}
    </div>,
  );
}
