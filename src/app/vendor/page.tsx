// Konsol Pengelola › Beranda (/vendor, VENDOR-PLAN 1): what waits today, for the roles this person holds, then the clinics being prepared,
// the clinics with trouble and why, the bills, the running support sessions and the latest changes. One reader (vendor_console_home, 0401);
// it returns names, states, codes, dates and counts, never a person of a clinic, an amount or a written reason (TEN-16). A block that is
// null belongs to a page this person may not open and is left out; an empty block says so. Built from the shared library alone, as Ringkasan
// Owner of the clinic app (DEC-384). There is no line over time: the reader gives the state of now, and nothing is drawn that it does not give.
import { Activity, Building2, ClipboardCheck, House, Receipt } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { type BarItem, BarList } from "../../components/dashboard/bar-list";
import { KpiCard, KpiGrid } from "../../components/dashboard/kpi-card";
import { DashboardCell, DashboardGrid, DashboardHeader, DashboardPage } from "../../components/dashboard/page";
import { CardRows, type CardRow } from "../../components/dashboard/rows-card";
import { CardNote, SectionCard, ShowMore } from "../../components/dashboard/section-card";
import { buttonVariants } from "../../components/ui/button";
import { StatusBadge } from "../../components/ui/status-badge";
import { Tile } from "../../components/ui/tile";
import { type Home, readHome } from "../../modules/vendor/home/home";
import { age, calendarDay, inOrder, matterView, type MatterView, NO_NAME } from "../../modules/vendor/home/labels";
import { reasonWords, stageView } from "../../modules/vendor/tenants/health";
import { actionLabel, reasonLabel } from "./audit/labels";
import { FIRST, homeColumns, ROWS, STATES } from "./_lib/home-columns";
import { consoleGate, gateOf, vendorPool } from "./_lib/server";
import { ConsoleShell, entryOf, mayOpen, RefusedScreen, whenWib } from "./_lib/shell";

const HREF = "/vendor";
export const metadata: Metadata = { title: "Beranda" };
const N = new Intl.NumberFormat("id-ID");
const TODAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "full", timeZone: "Asia/Jakarta" });
const LATEST = 4; // the whole log is Catatan Aktivitas

function MatterRow({ m }: { m: MatterView }) {
  const p = m.page ? entryOf(m.page) : undefined;
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0" data-matter={m.key.split(":")[0]}>
      <span className="flex min-w-0 flex-[1_1_16rem] items-center gap-3">
        <Tile icon={p?.icon ?? House} subject={p?.subject} />
        <span className="grid min-w-0 gap-0.5">
          <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{m.title}</span>
          {m.sub && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{m.sub}</span>}
        </span>
      </span>
      {m.waits ? (
        <span className="text-xs text-muted-foreground [overflow-wrap:anywhere] max-[699px]:pl-12">{m.waits}</span>
      ) : m.href && (
        <Link prefetch={false} href={m.href} aria-label={`${m.act}: ${m.title}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline max-[699px]:ml-12`}>{m.act}</Link>
      )}
    </li>
  );
}
/** One clinic with trouble as a row of the queue: its name, why, and its record. */
const troubleView = (t: NonNullable<Home["trouble"]>[number]): MatterView => ({
  key: `trouble:${t.id}`, page: "/vendor/kesehatan", title: `${t.name ?? NO_NAME} perlu dicek`, sub: t.reasons.filter((r) => r.tone !== "info").map(reasonWords).join(" · "),
  href: `/vendor/tenant/${t.id}`, act: "Lihat Sebabnya", waits: null,
});
const LIST = "m-0 grid min-w-0 list-none content-start divide-y divide-border p-0";

function Queue({ mine }: { mine: MatterView[] }) {
  return (
    <SectionCard id="perlu-ditangani" title="Perlu ditangani">
      {mine.length === 0 && <CardNote>Tidak ada yang menunggu Anda.</CardNote>}
      {mine.length > 0 && <ul aria-label="Perlu ditangani" className={LIST}>{mine.slice(0, FIRST).map((m) => <MatterRow key={m.key} m={m} />)}</ul>}
      {mine.length > FIRST && (
        <ShowMore n={mine.length - FIRST}>
          <ul aria-label="Perlu ditangani, lanjutan" className={LIST}>{mine.slice(FIRST).map((m) => <MatterRow key={m.key} m={m} />)}</ul>
        </ShowMore>
      )}
    </SectionCard>
  );
}

const dueWords = (days: number) => (days < 0 ? `lewat ${N.format(-days)} hari` : days === 0 ? "hari ini" : `${N.format(days)} hari lagi`);

const counted = (key: string, label: string, n: number): BarItem => ({ key, label, value: N.format(n), amount: n });
/** All clinics by the state they are in now. */
export const clinicStates = (c: Home["clinics"]): BarItem[] => [counted("live", "Beroperasi", c.live), counted("preparing", "Disiapkan", c.preparing), counted("suspended", "Ditangguhkan", c.suspended), counted("exit", "Dalam proses keluar", c.exit)];
/** The listed bills by when they are due, from late to later. The reader gives open bills up to 14 days ahead. */
export const billTimes = (bills: NonNullable<Home["bills"]>): BarItem[] => [
  counted("late", "Sudah lewat", bills.filter((b) => b.days < 0).length),
  counted("week", "Hari ini sampai 7 hari lagi", bills.filter((b) => b.days >= 0 && b.days <= 7).length),
  counted("next", "8 sampai 14 hari lagi", bills.filter((b) => b.days > 7).length),
];

/** The blocks beside and under the queue; null for a block whose page this person may not open. */
export function homeBlocks(h: Home, now: Date): { id: string; title: string; link?: { label: string; href: string }; empty: string; rows: CardRow[]; total: number }[] {
  const clinic = (id: string) => `/vendor/tenant/${id}`;
  const list = [
    h.preparing && {
      id: "disiapkan", title: "Sedang disiapkan", link: { label: "Lihat Semua", href: "/vendor/onboarding" }, empty: "Tidak ada klinik yang sedang disiapkan.",
      rows: h.preparing.map((p): CardRow => {
        const v = stageView(p.stage);
        return {
          key: p.id, href: p.state === "onboarding" ? `/vendor/onboarding/${p.id}` : clinic(p.id), title: p.name ?? NO_NAME,
          subtitle: [v.done !== null && v.total !== null ? `${N.format(v.done)} dari ${N.format(v.total)} selesai` : null, `Berikutnya: ${v.next}`].filter(Boolean).join(" · "),
          badge: <StatusBadge tone={v.turn === "KlinikMu" ? "warning" : "neutral"}>{`Giliran ${v.turn}`}</StatusBadge>,
        };
      }),
    },
    h.trouble && {
      id: "gangguan", title: "Klinik yang perlu dicek", link: { label: "Lihat Semua", href: "/vendor/tenant" }, empty: "Semua klinik berjalan normal.",
      rows: h.trouble.map((t): CardRow => ({
        key: t.id, href: clinic(t.id), title: t.name ?? NO_NAME, subtitle: t.reasons.filter((r) => r.tone !== "info").map(reasonWords).join(" · "),
        badge: t.reasons.some((r) => r.tone === "alert") ? <StatusBadge tone="blocked">Gangguan</StatusBadge> : <StatusBadge tone="warning">Perlu dicek</StatusBadge>,
      })),
    },
    h.bills && {
      id: "tagihan", title: "Tagihan jatuh tempo", link: { label: "Lihat Semua", href: "/vendor/tagihan" }, empty: "Tidak ada tagihan yang jatuh tempo dalam 14 hari.",
      rows: h.bills.map((b): CardRow => ({
        key: b.number, href: `/vendor/tagihan/${b.tenant_id}`, title: b.name ?? NO_NAME, subtitle: `${b.number} · ${calendarDay(b.due)}`,
        badge: <StatusBadge tone={b.days < 0 ? "blocked" : b.days <= 3 ? "warning" : "neutral"}>{`Jatuh tempo ${dueWords(b.days)}`}</StatusBadge>,
      })),
    },
    h.sessions && {
      id: "sesi", title: "Sesi dukungan berjalan", link: { label: "Lihat Semua", href: "/vendor/sesi" }, empty: "Tidak ada sesi dukungan yang berjalan.",
      rows: h.sessions.map((x): CardRow => ({
        key: x.id, href: "/vendor/sesi", title: x.name ?? NO_NAME, subtitle: `Berakhir ${whenWib(x.ends_at)}`,
        ...(x.mine && { badge: <StatusBadge tone="neutral">Sesi Anda</StatusBadge> }),
      })),
    },
    h.actions && {
      id: "aktivitas", title: "Yang terakhir dilakukan", link: { label: "Lihat Semua", href: "/vendor/audit" }, empty: "Belum ada perubahan yang tercatat.",
      rows: h.actions.slice(0, LATEST).map((a): CardRow => ({
        key: a.id, href: null, title: a.outcome === "denied" ? `${actionLabel(a.action)} (ditolak)` : actionLabel(a.action), subtitle: [a.actor ?? "Sistem", a.tenant, age(a.at, now)].filter(Boolean).join(" · "),
        ...(a.outcome === "denied" && { badge: <StatusBadge tone="blocked">{reasonLabel(a.reason) ?? "Ditolak"}</StatusBadge> }),
      })),
    },
  ];
  return list.flatMap((b) => (b ? [{ ...b, total: b.rows.length }] : []));
}

export default async function BerandaPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const r = await readHome(await vendorPool(), gate.caller);
  if (!r.ok) {
    const g = gateOf(r.reason);
    if (g.kind === "signed-out") redirect("/vendor/masuk");
    return <RefusedScreen reason={g.reason} />;
  }
  const h = r.data;
  const now = new Date(h.at);
  const roles = gate.user.roles;
  // Up to three clinics with trouble stand in the queue by name and reason; then their own card would only say it again.
  const named = h.queue.some((m) => m.kind === "trouble") && h.trouble !== null && h.trouble.length > 0 && h.trouble.length <= 3 ? h.trouble : [];
  const matters = inOrder(h.queue).flatMap((m) => (m.kind === "trouble" && named.length > 0 ? named.map(troubleView) : [matterView(m, now, roles.includes("platform_owner"))]));
  const others = matters.filter((m) => m.waits);
  const blocks = homeBlocks(h, now).filter((b) => b.id !== "gangguan" || named.length === 0);
  // Two columns that each end with their own content: the work at the left, who is on the way and what happened at the right.
  const mine = matters.filter((m) => !m.waits);
  const states = h.clinics.live + h.clinics.preparing + h.clinics.suspended + h.clinics.exit > 0 && (
    <SectionCard id="keadaan" title="Klinik menurut keadaan"><BarList label="Klinik menurut keadaan" items={clinicStates(h.clinics)} /></SectionCard>
  );
  const { work, beside } = homeColumns(blocks, mine.length, others.length, states ? STATES : 0);
  const late = h.bills?.filter((b) => b.days < 0).length ?? 0;
  const block = (b: (typeof blocks)[number]) => (
    <SectionCard key={b.id} id={b.id} className="h-auto" title={b.total > 0 ? `${b.title}${b.id === "aktivitas" ? "" : `\u00a0(${N.format(b.total)})`}` : b.title} link={b.total > 0 && b.link ? { ...b.link, quiet: true, prefetch: false } : undefined}>
      {b.id === "tagihan" && h.bills && b.total > 2 && <BarList label="Tagihan menurut jatuh tempo" subject="goods" items={billTimes(h.bills)} />}
      {b.total > 0 ? <CardRows label={b.title} rows={b.rows.map((r) => ({ ...r, prefetch: false }))} limit={ROWS} /> : <CardNote>{b.empty}</CardNote>}
    </SectionCard>
  );
  const figures = [
    <KpiCard key="jalan" id="klinik-jalan" icon={Building2} subject="main" label="Klinik beroperasi" value={N.format(h.clinics.live)} href="/vendor/tenant"
      note={h.clinics.suspended + h.clinics.exit > 0 ? `${N.format(h.clinics.suspended)} ditangguhkan, ${N.format(h.clinics.exit)} dalam proses keluar` : undefined} />,
    <KpiCard key="siap" id="klinik-siap" icon={ClipboardCheck} subject="care" label="Klinik disiapkan" value={N.format(h.clinics.preparing)} href={mayOpen(roles, "/vendor/onboarding") ? "/vendor/onboarding" : "/vendor/tenant"} />,
    h.trouble && <KpiCard key="cek" id="klinik-cek" icon={Activity} subject="office" label="Klinik perlu dicek" value={N.format(h.trouble.length)} href={named.length > 0 ? "#perlu-ditangani" : "#gangguan"} />,
    h.bills && <div key="tagihan" className={h.trouble ? "" : "@max-[40em]:col-span-full"}><KpiCard id="tagihan-dekat" icon={Receipt} subject="goods" label="Tagihan jatuh tempo" value={N.format(h.bills.length)} note={late > 0 ? `${N.format(late)} sudah lewat` : "Dalam 14 hari"} href="#tagihan" /></div>,
  ].filter(Boolean);

  return (
    <ConsoleShell user={gate.user} current={HREF}>
      <DashboardPage as="div">
        <DashboardHeader title="Beranda" scope={TODAY.format(now)} />
        <KpiGrid label="Klinik sekarang" cols={figures.length as 2 | 3 | 4}>{figures}</KpiGrid>
        <DashboardGrid>
          <DashboardCell span={beside.length > 0 || states ? { t3: 7, t4: 8 } : { t3: 12 }} start>
            <Queue mine={mine} />
            {others.length > 0 && (
              <SectionCard id="menunggu-orang-lain" title="Menunggu orang lain">
                <ul aria-label="Menunggu orang lain" className={LIST}>{others.map((m) => <MatterRow key={m.key} m={m} />)}</ul>
              </SectionCard>
            )}
            {work.length > 0 && <div className={`grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 ${work.length > 1 ? "@min-[44em]:grid-cols-2 @min-[44em]:[&>:last-child:nth-child(odd)]:col-span-2" : ""}`}>{work.map(block)}</div>}
          </DashboardCell>
          {(beside.length > 0 || states) && <DashboardCell span={{ t3: 5, t4: 4 }} start>{states}{beside.map(block)}</DashboardCell>}
        </DashboardGrid>
      </DashboardPage>
    </ConsoleShell>
  );
}
