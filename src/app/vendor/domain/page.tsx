// Konsol Pengelola › Situs Klinik › Domain (0426, DOM-10): own domains of all clinics, first those that wait for KlinikMu. A step done by hand at Cloudflare is
// recorded by one person and confirmed by another. Nothing is sent to Cloudflare from this page.
import type { Metadata } from "next";
import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusBadge } from "../../../components/ui/status-badge";
import { clinicSiteConfig } from "../../../modules/public-site/hosts";
import { type ConsoleDomain, consoleDomains } from "../../../modules/public-site/domains/db";
import { REASON_CONSOLE, STATE } from "../../../modules/public-site/domains/rules";
import { age, NO_NAME } from "../../../modules/vendor/home/labels";
import { consoleGate, vendorPool } from "../_lib/server";
import { Address } from "../_lib/address";
import { DetailsMenu } from "../_lib/details-menu";
import { Attentions, ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, SiteTabs, whenWib } from "../_lib/shell";
import s from "../_lib/console.module.css";
import { DomainActions } from "./actions";
import { nextStep, SLOTS } from "./words";

const HREF = "/vendor/domain";
export const metadata: Metadata = { title: "Situs Klinik" };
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
  const cells = (d: ConsoleDomain) => ({
    state: <><StatusBadge tone={STATE[d.state].tone}>{STATE[d.state].label}</StatusBadge>{d.reason && <p className={s.help}>{REASON_CONSOLE[d.reason]}</p>}</>,
    since: <span title={whenWib(d.since)}>{age(d.since, now)}</span>,
    next: <><p className={s.boxText}><Address text={nextStep(d, mode)} /></p>{d.hand_by && d.state !== "removed" && <p className={s.help}>{d.hand_ok_by ? `Dicatat ${d.hand_by}, dipastikan ${d.hand_ok_by}` : `Dicatat ${d.hand_by}, ${whenWib(d.hand_at!)}`}</p>}</>,
    act: <DomainActions d={{ id: d.id, name: d.name, state: d.state, step: d.step, mine: d.mine === true, slot: d.slot, noted: d.hand_scope }} scope={mode === "cloudflare" ? "turnstile" : "all"} mayStop={mayStop} />,
  });
  return (
    <ConsoleShell user={user} current={HREF}>
      <div className={s.page}>
        <PageHead href={HREF} lead="Domain milik klinik yang menjadi alamat situs dan booking mereka." />
        <SiteTabs roles={user.roles} here={HREF} />
        <Attentions items={[
          mode === "off" && { text: "Pemasangan domain baru sedang ditutup. Domain yang aktif tetap melayani." },
          slots >= SLOTS.warn && { text: `${slots} dari ${SLOTS.max} tempat Turnstile terpakai. Rencanakan paket berikutnya sebelum penuh.` },
        ]} />
        {one && <p className={s.boxText}>{all[0] ? `Hanya domain ${all[0].clinic ?? NO_NAME}.` : "Klinik ini belum memakai domain sendiri."} <Link prefetch={false} className={s.inlineLink} href={HREF}>Tampilkan semua klinik</Link></p>}
        <section className={s.section} aria-label={tab.label}>
          {/* The page has its row of tabs already (SiteTabs), so the state is a filter button with its list. */}
          <DetailsMenu key={tab.key} className={s.filterMenu}>
            <summary className={s.plain}><span className="font-normal whitespace-nowrap text-muted-foreground">Status:</span> {tab.label} ({all.filter(tab.has).length})<ChevronDown aria-hidden="true" className="size-4" /></summary>
            <ul className={`${s.popup} m-0 list-none`}>
              {TABS.map((t) => (
                <li key={t.key}>
                  <Link prefetch={false} className={s.popupRow} href={`${HREF}?${one ? `klinik=${encodeURIComponent(one)}&` : ""}bagian=${t.key}`} aria-current={t.key === tab.key ? "true" : undefined}>
                    <span className="min-w-0 flex-1">{t.label} ({all.filter(t.has).length})</span>
                    {t.key === tab.key && <Check aria-hidden="true" />}
                  </Link>
                </li>
              ))}
            </ul>
          </DetailsMenu>
          {rows.length === 0 ? <ListEmpty title={EMPTY[tab.key]} filtered={all.length > 0}>Klinik menambahkan domainnya sendiri di Situs Klinik, bagian Alamat Situs.</ListEmpty> : (
            <>
              <div className={s.tableWrap} role="region" aria-label={`Domain klinik: ${tab.label}`} tabIndex={0}>
                <table className={s.table}>
                  <caption className="sr-only">{`Domain klinik: ${tab.label}`}</caption>
                  <thead><tr><th scope="col">Domain</th><th scope="col">Status</th><th scope="col">Sejak</th><th scope="col">Langkah berikutnya</th><th scope="col">Aksi</th></tr></thead>
                  <tbody>
                    {rows.map((d) => {
                      const c = cells(d);
                      return (
                        <tr key={d.id} data-domain={d.name} data-state={d.state}>
                          <th scope="row">{d.name}{d.main && <> <StatusBadge tone="success">Alamat utama</StatusBadge></>}<p className={s.help}><Link prefetch={false} className={s.rowLink} href={`/vendor/tenant/${d.tenant_id}`}>{d.clinic ?? NO_NAME}</Link></p></th>
                          <td>{c.state}</td><td className="whitespace-nowrap">{c.since}</td><td>{c.next}</td><td>{c.act}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <ul className={s.cards} aria-label={`Domain klinik: ${tab.label}`}>
                {rows.map((d) => {
                  const c = cells(d);
                  return (
                    <li key={d.id} className={s.card}>
                      <p className={s.cardTitle}><Address text={d.name} /></p>
                      <Link prefetch={false} className={s.rowLink} href={`/vendor/tenant/${d.tenant_id}`}>{d.clinic ?? NO_NAME}</Link>
                      <div>{c.state}</div>
                      <dl className={s.pairs}><div><dt>Sejak</dt><dd>{c.since}</dd></div><div><dt>Berikutnya</dt><dd>{c.next}</dd></div></dl>
                      {c.act}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
        {!one && (
          <dl className={s.facts}>
            <div><dt>Kuota nama di Cloudflare</dt><dd>{names} dari 100 yang tanpa biaya</dd></div>
            <div><dt>Kuota domain di Turnstile</dt><dd>{slots} dari {SLOTS.max}</dd></div>
          </dl>
        )}
      </div>
    </ConsoleShell>
  );
}
