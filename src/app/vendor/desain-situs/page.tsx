// Konsol Vendor > Situs Klinik › Desain (CLINIC-SITE.md 6.4, ADR-7; drizzle/0429): the custom design of one clinic: preview, switch on, back to the default,
// history. Pemilik Platform only. Only clinics whose flag site_custom_design is on, or that have a history, are shown.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusBadge } from "../../../components/ui/status-badge";
import { previewUrl, PREVIEW_MINUTES } from "../../../modules/public-site/design-preview";
import { type DesignClinic, type DesignRow, listSiteDesigns } from "../../../modules/vendor/site-designs/site-designs";
import { CONTRACT } from "../../../site-designs/_contract";
import { CUSTOM_DESIGNS } from "../../../site-designs/_registry";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, pageName, PageHead, PermissionState, RefusedScreen, SiteTabs, WhenCell, whenWib } from "../_lib/shell";
import s from "../_lib/console.module.css";
import { ActivateForm, BackToDefault, CancelPreview, PreviewForm } from "./actions";

const HREF = "/vendor/desain-situs";
export const metadata: Metadata = { title: pageName(HREF) };

const labelOf = (key: string) => CUSTOM_DESIGNS.find((d) => d.key === key)?.label ?? key;
const usable = CUSTOM_DESIGNS.filter((d) => d.contract === CONTRACT);

const STATE = { preview: ["Pratinjau", "draft"], active: ["Dipakai", "success"], ended: ["Selesai", "neutral"] } as const;

function Clinic({ c, rows }: { c: DesignClinic; rows: DesignRow[] }) {
  const active = rows.find((r) => r.state === "active");
  const preview = rows.find((r) => r.state === "preview");
  const open = preview && c.flag && c.published ? previewUrl({ slug: c.slug, key: preview.design, contract: preview.contract }) : null;
  const inUse = active && c.flag ? labelOf(active.design) : "Tampilan standar";
  const others = usable.filter((d) => (!d.clinic || d.clinic === c.slug) && d.key !== preview?.design && d.key !== active?.design).map((d) => ({ key: d.key, label: d.label }));
  const title = `klinik-${c.id}`;
  return (
    <section className={s.section} aria-labelledby={title}>
      <h2 id={title} className={s.sectionTitle}>{c.name}</h2>
      <dl className={s.facts}>
        <div><dt>Dilihat pasien</dt><dd>{c.published ? inUse : "Situs belum terbit"}</dd></div>
        <div><dt>Izin desain khusus</dt><dd>{c.flag ? "Aktif" : <>Tidak aktif. <Link prefetch={false} className={s.inlineLink} href="/vendor/flag">Buka Izin</Link></>}</dd></div>
      </dl>
      {active && (
        <div className={s.box}>
          <p className={s.boxText}>{`${labelOf(active.design)} dipakai sejak ${whenWib(active.activated_at!)}, ${active.decision}: ${active.reason}`}</p>
          {!c.flag && <p className={s.boxMuted}>Izinnya sedang tidak aktif, jadi pasien melihat tampilan standar.</p>}
          <BackToDefault tenant={c.id} clinic={c.name} />
        </div>
      )}
      {preview && (
        <div className={s.box}>
          <p className={s.boxText}>{`Pratinjau ${labelOf(preview.design)} disiapkan ${preview.created_by}, ${whenWib(preview.created_at)}. Belum tampil untuk pasien.`}</p>
          {open ? (
            <p className={s.boxMuted}>
              <a className={s.inlineLink} href={open} target="_blank" rel="noopener noreferrer">Buka Pratinjau</a>
              {` Tautan berlaku ${PREVIEW_MINUTES} menit dan boleh dikirim ke klinik.`}
            </p>
          ) : (
            <p className={s.boxMuted}>{c.published ? "Pratinjau belum bisa dibuka. Periksa izin desain khusus." : "Pratinjau bisa dibuka setelah situs klinik terbit."}</p>
          )}
          {c.flag && (preview.opened_at
            ? <ActivateForm tenant={c.id} clinic={c.name} design={preview.design} label={labelOf(preview.design)} />
            : <p className={s.boxMuted}>Desain baru bisa dipakai setelah pratinjaunya dibuka dan tampil tanpa gangguan. Sesudah membukanya, muat ulang halaman ini.</p>)}
          <CancelPreview tenant={c.id} />
        </div>
      )}
      {c.flag && others.length > 0 && <PreviewForm tenant={c.id} clinic={c.name} designs={others} now={preview?.design} />}
      {rows.length > 0 && (
        <><div className={s.tableWrap} role="region" aria-label={`Riwayat desain ${c.name}`} tabIndex={0}>
          <table className={s.table}>
            <caption className="sr-only">{`Riwayat desain ${c.name}`}</caption>
            <thead><tr><th scope="col">Desain</th><th scope="col">Status</th><th scope="col">Disiapkan</th><th scope="col">Dipakai</th><th scope="col">Berakhir</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{labelOf(r.design)}</th>
                  <td><StatusBadge tone={STATE[r.state][1]}>{STATE[r.state][0]}</StatusBadge></td>
                  <td><WhenCell at={r.created_at} /><p className={s.help}>{r.created_by}</p></td>
                  <td>{r.activated_at ? <><WhenCell at={r.activated_at} /><p className={s.help}>{`${r.activated_by}, ${r.decision}`}</p></> : "Belum pernah"}</td>
                  <td>{r.ended_at ? <><WhenCell at={r.ended_at} /><p className={s.help}>{[r.ended_by_clinic ? "Owner klinik" : r.ended_by, r.end_reason].filter(Boolean).join(": ")}</p></> : "Masih berjalan"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className={s.cards} aria-label={`Riwayat desain ${c.name}`}>
          {rows.map((r) => (
            <li key={r.id} className={s.card}>
              <div className={s.rowHead}>
                <p className={s.cardTitle}>{labelOf(r.design)}</p>
                <StatusBadge tone={STATE[r.state][1]}>{STATE[r.state][0]}</StatusBadge>
              </div>
              <dl className={s.pairs}>
                <div><dt>Disiapkan</dt><dd>{whenWib(r.created_at)}<p className={s.help}>{r.created_by}</p></dd></div>
                <div><dt>Dipakai</dt><dd>{r.activated_at ? <>{whenWib(r.activated_at)}<p className={s.help}>{`${r.activated_by}, ${r.decision}`}</p></> : "Belum pernah"}</dd></div>
                <div><dt>Berakhir</dt><dd>{r.ended_at ? <>{whenWib(r.ended_at)}<p className={s.help}>{[r.ended_by_clinic ? "Owner klinik" : r.ended_by, r.end_reason].filter(Boolean).join(": ")}</p></> : "Masih berjalan"}</dd></div>
              </dl>
            </li>
          ))}
        </ul></>
      )}
    </section>
  );
}

export default async function SiteDesignPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return shell(<PermissionState title={pageName(HREF)} href={HREF} />);
  const head = <><PageHead href="/vendor/domain" lead="Desain yang dibuat atas permintaan satu klinik. Klinik lain memakai tampilan standar." /><SiteTabs roles={gate.user.roles} here={HREF} /></>;
  let res;
  try {
    res = await listSiteDesigns(await vendorPool(), gate.caller);
  } catch (e) {
    console.error("vendor/desain-situs: read failed", (e as { code?: string }).code ?? "unknown");
    res = { ok: false as const, code: "ERR_INTERNAL", reason: "read_error" };
  }
  if (!res.ok) {
    if (res.reason === "role_not_held") return shell(<PermissionState title={pageName(HREF)} href={HREF} />);
    return shell(
      <div className={s.page}>
        {head}
        <div className={s.box} role="alert" data-state="error">
          <p className={s.boxText}>Desain situs belum dapat dimuat.</p>
          <Link prefetch={false} href={HREF} className={s.plain}>Coba Lagi</Link>
        </div>
      </div>,
    );
  }
  const { clinics, rows } = res.data;
  return shell(
    <div className={s.page}>
      {head}
      {clinics.length === 0 ? (
        <ListEmpty title="Belum ada klinik dengan desain khusus." action={<Link prefetch={false} className={s.plain} href="/vendor/flag">Buka Izin</Link>}>
          Aktifkan dulu izin desain khusus untuk kliniknya di tab Izin.
        </ListEmpty>
      ) : (
        clinics.map((c) => <Clinic key={c.id} c={c} rows={rows.filter((r) => r.tenant_id === c.id)} />)
      )}
    </div>,
  );
}
