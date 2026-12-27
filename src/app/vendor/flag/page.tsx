// Konsol Vendor › Situs Klinik › Izin (UX-40 ▸ Flag, 19 §3, ADR-7; T-129 + HYG-024).
// Platform owner only; the catalogue, which clinic has what, and the switch (vendor_console_flag_set, drizzle/0429).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../_lib/scene";
import { listFeatureFlags } from "../../../modules/vendor/console/console";
import { StatusBadge } from "../../../components/ui/status-badge";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, SiteTabs, tenantParam, WhenCell, whenWib } from "../_lib/shell";
import s from "../_lib/console.module.css";
import { clinicNames, openClinics } from "../tenant/tenant-list";
import { FlagForm } from "./actions";

export const metadata: Metadata = { title: "Fitur Khusus Klinik" };

const HREF = "/vendor/flag";
const TITLE = "Fitur Khusus Klinik";
const LEAD = "Fitur di luar paket biasa yang dijanjikan ke satu klinik lewat kontraknya.";

export default async function FlagPage({ searchParams }: { searchParams: Promise<{ tenant?: string | string[] }> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  const denied = () => shell(<PermissionState title={TITLE} href={HREF} art={<PintuKhususScene />} />);
  if (!mayOpen(gate.user.roles, HREF)) return denied();
  if (tenantParam((await searchParams).tenant).kind === "invalid") notFound();

  const head = <><PageHead href="/vendor/domain" lead={LEAD} /><SiteTabs roles={gate.user.roles} here={HREF} /></>;
  let res;
  try {
    res = await listFeatureFlags(await vendorPool(), gate.caller);
  } catch (e) {
    console.error("vendor/flag: read failed", (e as { code?: string }).code ?? "unknown");
    res = { ok: false as const, code: "ERR_INTERNAL", reason: "read_error" };
  }
  if (!res.ok) {
    if (res.reason === "role_not_held") return denied();
    return shell(
      <div className={s.page}>
        {head}
        <div className={s.box} role="alert" data-state="error">
          <p className={s.boxText}>Daftar fitur khusus belum dapat dimuat.</p>
          <Link prefetch={false} href={HREF} className={s.plain}>
            Coba Lagi
          </Link>
        </div>
      </div>,
    );
  }

  const { catalogue, assignments, clinics = [] } = res.data;
  const names = new Map(catalogue.map((f) => [f.key, f.label]));
  const clinicOf = clinicNames(clinics);
  const choices = openClinics(clinics);
  return shell(
    <div className={s.page}>
      {head}
      {catalogue.length === 0 ? (
        <ListEmpty title="Belum ada fitur khusus.">
          Semua klinik memakai fitur yang sama. Fitur khusus baru muncul di sini setelah dibuat untuk kontrak satu klinik, lengkap dengan nomor kontraknya.
        </ListEmpty>
      ) : (
        <section className={s.section} aria-labelledby="daftar">
          <h2 id="daftar" className={s.sectionTitle}>Daftar fitur khusus</h2>
          <div className={s.tableWrap} role="region" aria-label="Daftar fitur khusus" tabIndex={0}>
            <table className={s.table}>
              <caption className="sr-only">Daftar fitur khusus</caption>
              <thead>
                <tr>
                  <th scope="col">Fitur</th>
                  <th scope="col">Nomor kontrak</th>
                </tr>
              </thead>
              <tbody>
                {catalogue.map((f) => (
                  <tr key={f.key}>
                    <th scope="row">
                      {f.label}
                      <p className={s.help}>{f.description}</p>
                      <p className={s.help}>Kode {f.key}</p>
                    </th>
                    <td>{f.tenderRef}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={s.cards} aria-label="Daftar fitur khusus">
            {catalogue.map((f) => (
              <li key={f.key} className={s.card}>
                <div>
                  <p className={s.cardTitle}>{f.label}</p>
                  <p className={s.help}>{f.description}</p>
                </div>
                <dl className={s.pairs}>
                  <div><dt>Kode</dt><dd>{f.key}</dd></div>
                  <div><dt>Nomor kontrak</dt><dd>{f.tenderRef}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
        </section>
      )}
      {catalogue.length > 0 && (
        <section className={s.section} aria-labelledby="klinik">
          <h2 id="klinik" className={s.sectionTitle}>Klinik dengan fitur khusus</h2>
          {assignments.length === 0 ? <div className={s.box}><p className={s.boxMuted}>Belum ada klinik yang memakainya.</p></div> : (
            <><div className={s.tableWrap} role="region" aria-label="Klinik dengan fitur khusus" tabIndex={0}>
              <table className={s.table}>
                <caption className="sr-only">Klinik dengan fitur khusus</caption>
                <thead><tr><th scope="col">Klinik</th><th scope="col">Fitur</th><th scope="col">Status</th><th scope="col">Keputusan</th><th scope="col">Diubah</th></tr></thead>
                <tbody>
                  {assignments.map((a) => (
                    <tr key={`${a.tenantId} ${a.flagKey}`}>
                      <th scope="row">{clinicOf.get(a.tenantId) ?? a.clinic ?? "Klinik tanpa nama"}</th>
                      <td>{names.get(a.flagKey) ?? a.flagKey}</td>
                      <td><StatusBadge tone={a.enabled ? "success" : "neutral"}>{a.enabled ? "Aktif" : "Tidak aktif"}</StatusBadge></td>
                      <td>{a.decisionRef}{a.reason && <p className={s.help}>{a.reason}</p>}</td>
                      <td><WhenCell at={a.updatedAt} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className={s.cards} aria-label="Klinik dengan fitur khusus">
              {assignments.map((a) => (
                <li key={`${a.tenantId} ${a.flagKey}`} className={s.card}>
                  <div className={s.rowHead}>
                    <p className={s.cardTitle}>{clinicOf.get(a.tenantId) ?? a.clinic ?? "Klinik tanpa nama"}</p>
                    <StatusBadge tone={a.enabled ? "success" : "neutral"}>{a.enabled ? "Aktif" : "Tidak aktif"}</StatusBadge>
                  </div>
                  <dl className={s.pairs}>
                    <div><dt>Fitur</dt><dd>{names.get(a.flagKey) ?? a.flagKey}</dd></div>
                    <div><dt>Keputusan</dt><dd>{a.decisionRef}</dd></div>
                    {a.reason && <div><dt>Alasan</dt><dd>{a.reason}</dd></div>}
                    <div><dt>Diubah</dt><dd>{whenWib(a.updatedAt)}</dd></div>
                  </dl>
                </li>
              ))}
            </ul></>
          )}
        </section>
      )}
      {catalogue.length > 0 && choices.length > 0 && (
        <section className={s.section} aria-labelledby="ubah">
          <h2 id="ubah" className={s.sectionTitle}>Ubah fitur khusus satu klinik</h2>
          <FlagForm clinics={choices} features={catalogue} on={assignments.filter((a) => a.enabled).map((a) => ({ tenant: a.tenantId, key: a.flagKey }))} />
        </section>
      )}
    </div>,
  );
}
