// Konsol Vendor > Situs Klinik › Desain (CLINIC-SITE.md 6.4, ADR-7; drizzle/0429): the custom design of one clinic: preview, switch on, back to the default,
// history. Pemilik Platform only. Only clinics whose flag site_custom_design is on, or that have a history, are shown.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Fragment } from "react";
import type { DataColumn } from "../../../components/templates/data-table";
import { Facts } from "../../../components/templates/facts";
import { FormSection } from "../../../components/templates/form-page";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { TablePart } from "../../../components/templates/table-part";
import { buttonVariants } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { Notice } from "../../../components/ui/notice";
import { StatusBadge } from "../../../components/ui/status-badge";
import { previewUrl, PREVIEW_MINUTES } from "../../../modules/public-site/design-preview";
import { type DesignClinic, type DesignRow, listSiteDesigns } from "../../../modules/vendor/site-designs/site-designs";
import { CONTRACT } from "../../../site-designs/_contract";
import { CUSTOM_DESIGNS } from "../../../site-designs/_registry";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, pageName, PageHead, PermissionState, RefusedScreen, SiteTabs, WhenCell, whenWib } from "../_lib/shell";
import { ActivateForm, BackToDefault, CancelPreview, PreviewForm } from "./actions";

const HREF = "/vendor/desain-situs";
export const metadata: Metadata = { title: pageName(HREF) };

const labelOf = (key: string) => CUSTOM_DESIGNS.find((d) => d.key === key)?.label ?? key;
const usable = CUSTOM_DESIGNS.filter((d) => d.contract === CONTRACT);

const STATE = { preview: ["Pratinjau", "draft"], active: ["Dipakai", "success"], ended: ["Selesai", "neutral"] } as const;

const TEXT = "m-0 text-sm text-foreground [overflow-wrap:anywhere]";
const NOTE = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const LINK = "font-medium text-primary underline-offset-2 hover:underline";

const badge = (r: DesignRow) => <StatusBadge tone={STATE[r.state][1]}>{STATE[r.state][0]}</StatusBadge>;
const usedBy = (r: DesignRow) => `${r.activated_by}, ${r.decision}`;
const endedBy = (r: DesignRow) => [r.ended_by_clinic ? "Owner klinik" : r.ended_by, r.end_reason].filter(Boolean).join(": ");
const COLUMNS: [DataColumn<DesignRow>, ...DataColumn<DesignRow>[]] = [
  { id: "desain", label: "Desain", cell: (r) => labelOf(r.design) },
  { id: "status", label: "Status", cell: badge },
  { id: "disiapkan", label: "Disiapkan", cell: (r) => <><WhenCell at={r.created_at} /><p className={FIELD_HINT}>{r.created_by}</p></> },
  { id: "dipakai", label: "Dipakai", cell: (r) => r.activated_at ? <><WhenCell at={r.activated_at} /><p className={FIELD_HINT}>{usedBy(r)}</p></> : "Belum pernah" },
  { id: "berakhir", label: "Berakhir", cell: (r) => r.ended_at ? <><WhenCell at={r.ended_at} /><p className={FIELD_HINT}>{endedBy(r)}</p></> : "Masih berjalan" },
];

function Clinic({ c, rows }: { c: DesignClinic; rows: DesignRow[] }) {
  const active = rows.find((r) => r.state === "active");
  const preview = rows.find((r) => r.state === "preview");
  const open = preview && c.flag && c.published ? previewUrl({ slug: c.slug, key: preview.design, contract: preview.contract }) : null;
  const inUse = active && c.flag ? labelOf(active.design) : "Tampilan standar";
  const others = usable.filter((d) => (!d.clinic || d.clinic === c.slug) && d.key !== preview?.design && d.key !== active?.design).map((d) => ({ key: d.key, label: d.label }));
  const choose = c.flag && others.length > 0 && <PreviewForm tenant={c.id} clinic={c.name} designs={others} now={preview?.design} />;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <FormSection id={`klinik-${c.id}`} title={c.name} stacked>
        <Facts rows={[
          ["Dilihat pasien", (
            <Fragment key="dilihat">
              {c.published ? inUse : "Situs belum terbit"}
              {active && <span className={`${FIELD_HINT} block`}>{`${labelOf(active.design)} dipakai sejak ${whenWib(active.activated_at!)}, ${active.decision}: ${active.reason}`}</span>}
              {active && !c.flag && <span className="block text-muted-foreground">Izinnya sedang tidak aktif, jadi pasien melihat tampilan standar.</span>}
            </Fragment>
          )],
          ["Izin desain khusus", c.flag ? "Aktif" : <>Tidak aktif. <Link prefetch={false} className={LINK} href="/vendor/flag">Buka Izin</Link></>],
        ]} />
        {preview && (
          <div className="grid min-w-0 gap-3">
            <p className={TEXT}>{`Pratinjau ${labelOf(preview.design)} disiapkan ${preview.created_by}, ${whenWib(preview.created_at)}. Belum tampil untuk pasien.`}</p>
            {open ? (
              <p className={NOTE}>
                <a className={`${LINK} pointer-coarse:inline-flex pointer-coarse:min-h-[var(--target)] pointer-coarse:items-center`} href={open} target="_blank" rel="noopener noreferrer">Buka Pratinjau</a>
                {` Tautan berlaku ${PREVIEW_MINUTES} menit dan boleh dikirim ke klinik.`}
              </p>
            ) : (
              <p className={NOTE}>{c.published ? "Pratinjau belum bisa dibuka. Periksa izin desain khusus." : "Pratinjau bisa dibuka setelah situs klinik terbit."}</p>
            )}
            {c.flag && (preview.opened_at
              ? <ActivateForm tenant={c.id} clinic={c.name} design={preview.design} label={labelOf(preview.design)} />
              : <p className={NOTE}>Desain baru bisa dipakai setelah pratinjaunya dibuka dan tampil tanpa gangguan. Sesudah membukanya, muat ulang halaman ini.</p>)}
            <div className="grid min-w-0 justify-items-start gap-2"><CancelPreview tenant={c.id} /></div>
          </div>
        )}
        {/* The first design is why the page is opened; another one beside a preview or a design in use is folded. */}
        {choose && (active || preview ? <Disclosure summary={preview ? "Ganti pratinjau dengan desain lain" : "Siapkan pratinjau desain lain"}>{choose}</Disclosure> : <div>{choose}</div>)}
        {active && <Disclosure tone="danger" summary="Kembali ke tampilan standar"><BackToDefault tenant={c.id} clinic={c.name} /></Disclosure>}
      </FormSection>
      {rows.length > 0 && (
        <TablePart title={`Riwayat desain ${c.name}`}>
          <TableOrRows label={`Riwayat desain ${c.name}`} columns={COLUMNS} rows={rows} rowKey={(r) => r.id} row={(r) => (
            <WorkRow key={r.id} name={labelOf(r.design)} badge={badge(r)}>
              <div className="grid min-w-0 gap-1">
                <p className={FIELD_HINT}>Disiapkan {whenWib(r.created_at)}, {r.created_by}</p>
                <p className={FIELD_HINT}>Dipakai: {r.activated_at ? `${whenWib(r.activated_at)}, ${usedBy(r)}` : "Belum pernah"}</p>
                <p className={FIELD_HINT}>Berakhir: {r.ended_at ? `${whenWib(r.ended_at)}, ${endedBy(r)}` : "Masih berjalan"}</p>
              </div>
            </WorkRow>
          )} />
        </TablePart>
      )}
    </div>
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
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        {head}
        <Notice tone="danger" data-state="error" action={<Link prefetch={false} href={HREF} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Coba Lagi</Link>}>Desain situs belum bisa dimuat.</Notice>
      </div>,
    );
  }
  const { clinics, rows } = res.data;
  return shell(
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {head}
      {clinics.length === 0 ? (
        <ListEmpty title="Belum ada klinik dengan desain khusus." action={<Link prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`} href="/vendor/flag">Buka Izin</Link>}>
          Aktifkan dulu izin desain khusus untuk kliniknya di tab Izin.
        </ListEmpty>
      ) : (
        clinics.map((c) => <Clinic key={c.id} c={c} rows={rows.filter((r) => r.tenant_id === c.id)} />)
      )}
    </div>,
  );
}
