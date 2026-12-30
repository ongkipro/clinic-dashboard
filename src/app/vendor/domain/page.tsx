// Konsol Pengelola › Situs Klinik › Domain (0426, DOM-10): own domains of all clinics, first those that wait for KlinikMu. A step done by hand at Cloudflare is
// recorded by one person and confirmed by another. Nothing is sent to Cloudflare from this page.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { DataColumn } from "../../../components/templates/data-table";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { TablePart } from "../../../components/templates/table-part";
import { KpiRow } from "../../../components/templates/templates";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge } from "../../../components/ui/status-badge";
import { clinicSiteConfig } from "../../../modules/public-site/hosts";
import { type ConsoleDomain, consoleDomains } from "../../../modules/public-site/domains/db";
import { REASON_CONSOLE, STATE } from "../../../modules/public-site/domains/rules";
import { age, NO_NAME } from "../../../modules/vendor/home/labels";
import { consoleGate, vendorPool } from "../_lib/server";
import { Address } from "../_lib/address";
import { Attentions, ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, SiteTabs, whenWib } from "../_lib/shell";
import { DomainActions } from "./actions";
import { nextStep, SLOTS } from "./words";

const HREF = "/vendor/domain";
export const metadata: Metadata = { title: "Situs Klinik" };
const LINK = "inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center text-sm font-medium text-primary underline-offset-2 [overflow-wrap:anywhere] hover:underline";
const TABS = [
  { key: "tindakan", label: "Perlu ditangani", has: (d: ConsoleDomain) => d.step !== null },
  { key: "berjalan", label: "Sedang dipasang", has: (d: ConsoleDomain) => d.step === null && (d.state === "waiting" || d.state === "checking") },
  { key: "aktif", label: "Aktif", has: (d: ConsoleDomain) => d.state === "active" },
  { key: "lainnya", label: "Berhenti", has: (d: ConsoleDomain) => d.step === null && (d.state === "failed" || d.state === "removed") },
] as const;
const EMPTY = { tindakan: "Tidak ada domain yang menunggu KlinikMu.", berjalan: "Tidak ada domain yang sedang dipasang.", aktif: "Belum ada domain klinik yang aktif.", lainnya: "Tidak ada domain yang berhenti dalam 30 hari ini." } as const;

export default async function DomainPage({ searchParams }: { searchParams: Promise<{ bagian?: string | string[]; klinik?: string | string[] }> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const { user } = gate;
  if (!mayOpen(user.roles, HREF)) return <ConsoleShell user={user} current={HREF}><PermissionState title="Situs Klinik" href={HREF} /></ConsoleShell>;
  const r = await consoleDomains(await vendorPool(), gate.caller);
  if (!r.ok) return <RefusedScreen reason={r.reason ?? "forbidden"} />;
  const { rows: every, slots, names } = r.data;
  const { bagian: asked, klinik } = await searchParams;
  // From a clinic's record: only its own names. An id that is no clinic's shows an empty list, never all.
  const one = typeof klinik === "string" && klinik ? klinik : null;
  const all = one ? every.filter((d) => d.tenant_id === one) : every;
  const mode = clinicSiteConfig().adapter;
  const tab = TABS.find((t) => t.key === asked) ?? TABS.find((t) => all.some(t.has)) ?? TABS[0];
  const rows = all.filter(tab.has);
  const now = new Date();
  const mayStop = user.roles.some((x) => x === "platform_owner" || x === "support");
  const label = `Domain klinik: ${tab.label}`;
  const badge = (d: ConsoleDomain) => <StatusBadge tone={STATE[d.state].tone}>{STATE[d.state].label}</StatusBadge>;
  const main = (d: ConsoleDomain) => d.main && <StatusBadge tone="success">Alamat utama</StatusBadge>;
  const why = (d: ConsoleDomain) => d.reason && <p className={FIELD_HINT}>{REASON_CONSOLE[d.reason]}</p>;
  const since = (d: ConsoleDomain) => <span title={whenWib(d.since)}>{age(d.since, now)}</span>;
  const next = (d: ConsoleDomain) => (
    <>
      <p className="m-0 text-sm [overflow-wrap:anywhere]"><Address text={nextStep(d, mode)} /></p>
      {d.hand_by && d.state !== "removed" && <p className={FIELD_HINT}>{d.hand_ok_by ? `Dicatat ${d.hand_by}, dipastikan ${d.hand_ok_by}` : `Dicatat ${d.hand_by}, ${whenWib(d.hand_at!)}`}</p>}
    </>
  );
  const act = (d: ConsoleDomain) => <DomainActions d={{ id: d.id, name: d.name, state: d.state, step: d.step, mine: d.mine === true, slot: d.slot, noted: d.hand_scope }} scope={mode === "cloudflare" ? "turnstile" : "all"} mayStop={mayStop} />;
  const clinic = (d: ConsoleDomain) => <Link prefetch={false} className={LINK} href={`/vendor/tenant/${d.tenant_id}`}>{d.clinic ?? NO_NAME}</Link>;
  const columns: [DataColumn<ConsoleDomain>, ...DataColumn<ConsoleDomain>[]] = [
    { id: "domain", label: "Domain", cell: (d) => (
      <span className="grid min-w-0 justify-items-start">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><span className="min-w-0"><Address text={d.name} /></span>{main(d)}</span>
        {clinic(d)}
      </span>
    ) },
    { id: "status", label: "Status", cell: (d) => <>{badge(d)}{why(d)}</> },
    { id: "sejak", label: "Sejak", cell: (d) => <span className="whitespace-nowrap">{since(d)}</span> },
    { id: "berikutnya", label: "Langkah berikutnya", fill: true, cell: next },
    { id: "aksi", label: "Aksi", cell: act },
  ];
  return (
    <ConsoleShell user={user} current={HREF}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead href={HREF} lead="Domain milik klinik yang menjadi alamat situs dan booking mereka." />
        <SiteTabs roles={user.roles} here={HREF} />
        <Attentions items={[
          mode === "off" && { text: "Pemasangan domain baru sedang ditutup. Domain yang aktif tetap melayani." },
          slots >= SLOTS.warn && { text: `${slots} dari ${SLOTS.max} tempat Turnstile terpakai. Rencanakan paket berikutnya sebelum penuh.` },
        ]} />
        {one && <p className="m-0 text-sm [overflow-wrap:anywhere]">{all[0] ? `Hanya domain ${all[0].clinic ?? NO_NAME}.` : "Klinik ini belum memakai domain sendiri."} <Link prefetch={false} className={LINK} href={HREF}>Tampilkan semua klinik</Link></p>}
        {!one && <KpiRow items={[{ label: "Kuota nama di Cloudflare", value: String(names), basis: "dari 100 yang tanpa biaya" }, { label: "Kuota domain di Turnstile", value: String(slots), basis: `dari ${SLOTS.max}` }]} />}
        <LinkTabs variant="pills" label="Status domain" ariaCurrent="true"
          items={TABS.map((t) => ({ label: t.label, count: all.filter(t.has).length, active: t.key === tab.key, href: `${HREF}?${one ? `klinik=${encodeURIComponent(one)}&` : ""}bagian=${t.key}` }))} />
        {rows.length === 0 ? <ListEmpty title={EMPTY[tab.key]} filtered={all.length > 0}>Klinik menambahkan domainnya sendiri di Situs Klinik, bagian Alamat Situs.</ListEmpty> : (
          <TablePart title={tab.label}>
            <TableOrRows wide label={label} columns={columns} rows={rows} rowKey={(d) => d.id} mark={(d) => ({ "data-domain": d.name, "data-state": d.state })} row={(d) => (
              <WorkRow key={d.id} name={<Address text={d.name} />} badge={<>{badge(d)}{main(d)}</>} detail={<>{clinic(d)} · sejak {since(d)}</>} next={act(d)}>
                <div className="grid min-w-0 gap-1">{why(d)}{next(d)}</div>
              </WorkRow>
            )} />
          </TablePart>
        )}
      </div>
    </ConsoleShell>
  );
}
