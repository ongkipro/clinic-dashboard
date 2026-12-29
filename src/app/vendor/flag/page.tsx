// Konsol Vendor › Situs Klinik › Izin (UX-40 ▸ Flag, 19 §3, ADR-7; T-129 + HYG-024).
// Platform owner only; the catalogue, which clinic has what, and the switch (vendor_console_flag_set, drizzle/0429).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../_lib/scene";
import { listFeatureFlags } from "../../../modules/vendor/console/console";
import type { DataColumn } from "../../../components/templates/data-table";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { TablePart } from "../../../components/templates/table-part";
import { CardNote } from "../../../components/dashboard/section-card";
import { buttonVariants } from "../../../components/ui/button";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { Notice } from "../../../components/ui/notice";
import { StatusBadge } from "../../../components/ui/status-badge";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, SiteTabs, tenantParam, WhenCell, whenWib } from "../_lib/shell";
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
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        {head}
        <Notice tone="danger" data-state="error" action={<Link prefetch={false} href={HREF} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Coba Lagi</Link>}>Daftar fitur khusus belum bisa dimuat.</Notice>
      </div>,
    );
  }

  const { catalogue, assignments, clinics = [] } = res.data;
  const names = new Map(catalogue.map((f) => [f.key, f.label]));
  const clinicOf = clinicNames(clinics);
  const choices = openClinics(clinics);
  type Assigned = (typeof assignments)[number];
  const clinicName = (a: Assigned) => clinicOf.get(a.tenantId) ?? a.clinic ?? "Klinik tanpa nama";
  const feature = (a: Assigned) => names.get(a.flagKey) ?? a.flagKey;
  const badge = (a: Assigned) => <StatusBadge tone={a.enabled ? "success" : "neutral"}>{a.enabled ? "Aktif" : "Tidak aktif"}</StatusBadge>;
  const catalogueColumns: [DataColumn<(typeof catalogue)[number]>, ...DataColumn<(typeof catalogue)[number]>[]] = [
    { id: "fitur", label: "Fitur", cell: (f) => <ItemCell name={f.label} code={<>{f.description}<span className="block">Kode {f.key}</span></>} /> },
    { id: "kontrak", label: "Nomor kontrak", cell: (f) => f.tenderRef },
  ];
  const columns: [DataColumn<Assigned>, ...DataColumn<Assigned>[]] = [
    { id: "klinik", label: "Klinik", cell: clinicName },
    { id: "fitur", label: "Fitur", cell: feature },
    { id: "status", label: "Status", cell: badge },
    { id: "keputusan", label: "Keputusan", fill: true, cell: (a) => <>{a.decisionRef}{a.reason && <p className={FIELD_HINT}>{a.reason}</p>}</> },
    { id: "diubah", label: "Diubah", cell: (a) => <WhenCell at={a.updatedAt} /> },
  ];
  return shell(
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {head}
      {catalogue.length === 0 ? (
        <ListEmpty title="Belum ada fitur khusus.">
          Semua klinik memakai fitur yang sama. Fitur khusus baru muncul di sini setelah dibuat untuk kontrak satu klinik, lengkap dengan nomor kontraknya.
        </ListEmpty>
      ) : (
        <TablePart id="daftar" title="Daftar fitur khusus">
          <TableOrRows label="Daftar fitur khusus" columns={catalogueColumns} rows={catalogue} rowKey={(f) => f.key}
            row={(f) => <WorkRow key={f.key} name={f.label} detail={f.description}><p className={FIELD_HINT}>Kode {f.key} · Nomor kontrak {f.tenderRef}</p></WorkRow>} />
        </TablePart>
      )}
      {catalogue.length > 0 && (
        <TablePart id="klinik" title="Klinik dengan fitur khusus">
          {assignments.length === 0 ? <CardNote>Belum ada klinik yang memakainya.</CardNote> : (
            <TableOrRows label="Klinik dengan fitur khusus" columns={columns} rows={assignments} rowKey={(a) => `${a.tenantId} ${a.flagKey}`} row={(a) => (
              <WorkRow key={`${a.tenantId} ${a.flagKey}`} name={clinicName(a)} badge={badge(a)} detail={feature(a)}>
                <p className={FIELD_HINT}>{[a.decisionRef, a.reason, `diubah ${whenWib(a.updatedAt)}`].filter(Boolean).join(" · ")}</p>
              </WorkRow>
            )} />
          )}
        </TablePart>
      )}
      {catalogue.length > 0 && choices.length > 0 && (
        <FlagForm clinics={choices} features={catalogue} on={assignments.filter((a) => a.enabled).map((a) => ({ tenant: a.tenantId, key: a.flagKey }))} />
      )}
    </div>,
  );
}
