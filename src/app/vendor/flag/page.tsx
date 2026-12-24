// Konsol Vendor › Fitur Khusus Klinik (UX-40 ▸ Flag, 19 §3, ADR-7; T-129 + HYG-024).
// Platform owner only; reads platform_feature_flags + tenant_feature_flags (Release 1 ships empty catalogue, writes closed).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../_lib/scene";
import { listFeatureFlags } from "../../../modules/vendor/console/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, tenantParam } from "../_lib/shell";
import s from "../_lib/console.module.css";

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
        <PageHead href={HREF} title={TITLE} lead={LEAD} />
        <div className={s.box} role="alert" data-state="error">
          <p className={s.boxText}>Daftar fitur khusus belum dapat dimuat.</p>
          <Link prefetch={false} href={HREF} className={s.plain}>
            Coba Lagi
          </Link>
        </div>
      </div>,
    );
  }

  const { catalogue } = res.data;
  return shell(
    <div className={s.page}>
      <PageHead href={HREF} title={TITLE} lead={LEAD} />
      {catalogue.length === 0 ? (
        <ListEmpty title="Belum ada fitur khusus.">
          Semua klinik memakai fitur yang sama. Fitur khusus baru muncul di sini setelah dibuat untuk kontrak satu klinik, lengkap dengan nomor kontraknya.
        </ListEmpty>
      ) : (
        <section className={s.section} aria-labelledby="daftar">
          <h2 id="daftar" className={s.sectionTitle}>Daftar fitur khusus</h2>
          <div className={`${s.tableWrap} ${s.tableAlways}`} role="region" aria-label="Daftar fitur khusus" tabIndex={0}>
            <table className={s.table}>
              <caption className="sr-only">Daftar fitur khusus</caption>
              <thead>
                <tr>
                  <th scope="col">Kode</th>
                  <th scope="col">Fitur</th>
                  <th scope="col">Nomor kontrak</th>
                </tr>
              </thead>
              <tbody>
                {catalogue.map((f) => (
                  <tr key={f.key}>
                    <th scope="row">{f.key}</th>
                    <td>
                      {f.label}
                      <p className={s.help}>{f.description}</p>
                    </td>
                    <td>{f.tenderRef}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>,
  );
}
