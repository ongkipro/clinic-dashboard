// Konsol Pengelola › Kesehatan Sistem view (UX-45, PR-62; Hybrid shadcn/ui Admin Console).
import { Archive, Building2, Cpu, DatabaseBackup, ScrollText, Webhook } from "lucide-react";
import Link from "next/link";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { KpiCard, KpiGrid } from "../../../components/dashboard/kpi-card";
import { SectionCard } from "../../../components/dashboard/section-card";
import type { DataColumn } from "../../../components/templates/data-table";
import { Facts } from "../../../components/templates/facts";
import { FormSection } from "../../../components/templates/form-page";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { StateView } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { FIELD_HINT, SECTION_H2, SURFACE_CARD } from "../../../components/ui/form-styles";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { Attentions, ListEmpty, PageHead, PermissionState, WhenCell } from "../_lib/shell";
import {
  duration, filterHref, type Filter, type Health, needsAttention, NOT_MEASURED_COPY, opsReasons, PROVIDER_LABEL, PROVIDERS, type ProviderRow, type Status,
  labelOf, showCount, statusOf, type TenantHealth, type Tone, type ViewState, when,
} from "./model";
import { reasonHelp } from "../../../modules/vendor/tenants/health";
import { NO_NAME } from "../../../modules/vendor/home/labels";

const TONE: Record<Tone, { badgeTone: StatusTone; label: string; order: number }> = {
  alert: { badgeTone: "danger", label: "Lewat batas", order: 0 },
  warning: { badgeTone: "warning", label: "Perlu dicek", order: 1 },
  ok: { badgeTone: "success", label: "Normal", order: 2 },
  off: { badgeTone: "neutral", label: "Belum dihubungkan", order: 2 },
  idle: { badgeTone: "neutral", label: "Belum ada aktivitas", order: 2 },
  none: { badgeTone: "neutral", label: "Tidak ada data", order: 2 },
};
const PAGE = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4";
const STRONG = "m-0 text-sm font-medium [overflow-wrap:anywhere]";
const MUTED = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const PAIRS = "m-0 grid min-w-0 gap-y-1.5 text-sm [&>div]:flex [&>div]:min-w-0 [&>div]:flex-wrap [&>div]:items-baseline [&>div]:justify-between [&>div]:gap-x-3 [&_dd]:m-0 [&_dd]:min-w-0 [&_dd]:text-right [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted-foreground";
const codesText = (p: ProviderRow) => p.codes.map((c) => `${c.code} (${c.count})`).join(", ");
const failed1h = (p: ProviderRow) =>
  p.failed1h.kind === "count" && p.attempts1h.kind === "count" && p.attempts1h.value > 0 ? `${showCount(p.failed1h)} / ${showCount(p.attempts1h)}` : showCount(p.failed1h);
// The outbox reader has no last activity: said, not "Belum ada".
const lastActivity = (p: ProviderRow) => ((p.provider === "outbox" || p.provider === "clinic") && !p.lastActivity ? "Tidak diukur" : when(p.lastActivity));

// The next step for a clinic in trouble is its own page, which every role of this page may open.
const Clinic = ({ t, service }: { t: TenantHealth; service?: string }) => <ItemCell name={t.name ?? NO_NAME} href={`/vendor/tenant/${t.id}`} code={service} />;

function Badge({ tone }: { tone: Tone }) {
  return <StatusBadge tone={TONE[tone].badgeTone}>{TONE[tone].label}</StatusBadge>;
}

// Every row of the page, with its status; what needs a look comes first, the rest keeps its order (clinic, then provider).
const linesOf = (tenants: TenantHealth[], workerSeen: boolean) =>
  tenants.flatMap((t) => t.providers.map((p) => ({ t, p, st: statusOf(p, workerSeen) }))).sort((a, b) => TONE[a.st.tone].order - TONE[b.st.tone].order);
const workerSeen = (h: Health) => Boolean(h.ops?.worker.snap.lastBeatAt);

// Our own server first (console-17): without the worker nothing is sent for any clinic, without a backup nothing can be brought back. Red, and never among the quiet rows.
function Server({ h }: { h: Health }) {
  const w = h.ops?.worker; const b = h.ops?.backup;
  const down = !w || w.check.reasons.some((r) => r === "worker_never_seen" || r === "worker_stale");
  const lost = !b || b.check.reasons.some((r) => r === "backup_missing" || r === "backup_stale");
  if (!down && !lost) return null;
  return (
    <div data-server="">
      <FormSection id="server" title="Server KlinikMu perlu ditangani" action={<StatusBadge tone="danger">Gangguan</StatusBadge>}>
        {down && (
          <div data-watch="worker" className="grid gap-1">
            <p className={STRONG}>{w?.snap.lastBeatAt ? `Proses latar belakang berhenti, tanda terakhir ${when(w.snap.lastBeatAt)}` : "Proses latar belakang belum pernah berjalan"}</p>
            <p className={MUTED}>Pengingat WhatsApp, SATUSEHAT, dan pemberitahuan semua klinik tidak terkirim. Minta pengelola server menjalankan proses latar belakang lagi.</p>
          </div>
        )}
        {lost && (
          <div data-watch="backup" className="grid gap-1">
            <p className={STRONG}>{b?.snap.lastAt ? `Cadangan data terlambat, terakhir ${when(b.snap.lastAt)}` : "Belum ada cadangan data"}</p>
            <p className={MUTED}>Bila server rusak sekarang, {b?.snap.lastAt ? "perubahan sejak saat itu bisa hilang" : "data semua klinik bisa hilang"}. Minta pengelola server menjalankan dan memeriksa cadangan.</p>
          </div>
        )}
      </FormSection>
    </div>
  );
}

const num = (value: number) => showCount({ kind: "count", value });
const Look = () => <StatusBadge tone="danger">Perlu dicek</StatusBadge>;
// The figures of the console's other pages (KpiCard). The list below names what needs a look, so no strip repeats it here.
function Summary({ h, attention, filtered }: { h: Health; attention: number; filtered: boolean }) {
  const { worker, backup, audit } = h.ops ?? {};
  const cards = [
    <KpiCard key="clinics" id="clinics" icon={Building2} subject="main" label="Klinik perlu dicek" value={num(attention)} note={`Dari ${num(h.tenants.length)} klinik`}
      href={attention > 0 && !filtered ? filterHref({ provider: null, attention: true }) : undefined} />,
    <KpiCard key="unrouted" id="unrouted" icon={Webhook} subject="care" label="Pesan masuk tanpa tujuan" value={showCount(h.platform.unrouted)} note="24 jam terakhir" />,
    worker?.snap.lastBeatAt && (
      <KpiCard key="worker" id="worker_heartbeat" icon={Cpu} subject="office" label="Proses latar belakang" value={worker.snap.beatAgeSeconds === null ? "Berjalan" : `${duration(worker.snap.beatAgeSeconds)} lalu`}
        note={[...opsReasons(worker.check), `Pekerjaan menunggu ${num(worker.outbox.pending)}`].join(". ")}
        trend={<span><Badge tone={worker.check.status === "ok" ? "ok" : "alert"} /></span>} />
    ),
    backup?.snap.lastAt && (
      <KpiCard key="backup" id="backup_age" icon={DatabaseBackup} subject="goods" label="Umur cadangan data" value={backup.snap.ageSeconds === null ? "Tidak diketahui" : duration(backup.snap.ageSeconds)}
        note={`Terakhir ${when(backup.snap.lastAt)}. ${backup.check.status === "ok" ? "Dalam batas." : `${opsReasons(backup.check).join(". ")}.`}`} trend={backup.check.status === "degraded" && <span><Look /></span>} />
    ),
    audit && (
      <KpiCard key="audit" id="audit_check" icon={ScrollText} subject="main" label="Log audit" value={audit.snap.broken > 0 ? `${num(audit.snap.broken)} rusak` : "Utuh"}
        note={[...opsReasons(audit.check), `${num(audit.snap.clinics)} klinik diperiksa`].join(". ")}
        trend={audit.check.status === "degraded" && <span><Look /></span>} />
    ),
    h.platform.walReadable && (
      <KpiCard key="wal" id="wal_archive" icon={Archive} subject="goods" label="Arsip database terakhir" value={when(h.platform.walArchivedAt)}
        note={h.platform.walFailedAt ? `Gagal terakhir ${when(h.platform.walFailedAt)}` : undefined} />
    ),
  ].filter(Boolean);
  return (
    <section aria-label="Ringkasan">
      <div className="@container min-w-0">
        <KpiGrid label="Ringkasan kesehatan" cols={cards.length <= 4 ? (cards.length as 2 | 3 | 4) : 3}>{cards}</KpiGrid>
      </div>
    </section>
  );
}

// What stands behind the figures of our own server; what is wrong is said on the figure itself, so nothing here is a warning.
function ServerFacts({ h }: { h: Health }) {
  const { worker, audit } = h.ops ?? {};
  const rows = [
    worker?.snap.lastBeatAt && ["Proses latar belakang", `Tanda terakhir ${when(worker.snap.lastBeatAt)}.${worker.outbox.oldestPendingSeconds !== null ? ` Pekerjaan tertua menunggu ${duration(worker.outbox.oldestPendingSeconds)}.` : ""}`],
    audit && ["Log audit", `${audit.snap.broken > 0 ? "Klinik yang lognya rusak bertanda Gangguan di daftar klinik. " : ""}Pemeriksaan paling lama ${when(audit.snap.checkedAt)}. ${audit.snap.copiedAt ? `Salinan ${when(audit.snap.copiedAt)}.` : "Salinan di luar server belum diatur."}`],
    h.platform.walReadable && ["Arsip database", "Batas data yang bisa hilang bila server rusak: perubahan setelah arsip terakhir."],
  ].filter((x) => Boolean(x)) as [string, string][];
  if (rows.length === 0) return null;
  return <FormSection id="rincian-server" title="Rincian server" stacked><Facts rows={rows} /></FormSection>;
}

// When the figures were read and what counts as over the limit: the foot of the list.
function Freshness({ at }: { at: string }) {
  return (
    <p className={FIELD_HINT}>
      Diperbarui {when(at)}. Batas peringatan: antrean menunggu lebih dari 15 menit, atau lebih dari 5% kiriman SATUSEHAT gagal dalam 1 jam. Layanan yang belum dihubungkan klinik tidak dihitung.
    </p>
  );
}

// Everything without a source in one card at the end, so it never stands before a real problem.
function Unmeasured({ h }: { h: Health }) {
  const items = [
    ...h.notMeasured.map((k) => ({ key: k as string, ...NOT_MEASURED_COPY[k] })),
    ...(h.platform.walReadable ? [] : [{ key: "wal_archive", label: "Arsip database terakhir", why: "Arsip database tidak aktif di server ini" }]),
  ];
  if (items.length === 0) return null;
  return (
    <SectionCard id="belum-terpantau" title="Belum terpantau">
      <dl className={PAIRS}>
        {items.map((i) => <div key={i.key} data-metric={i.key} data-state="not_measured"><dt>{i.label}</dt><dd>{i.why}</dd></div>)}
      </dl>
    </SectionCard>
  );
}

// The head of the list: title, the one switch at the right, then the services, above the table and not in a card around it (V-34).
function ListHead({ f }: { f: Filter }) {
  const items = [
    { label: "Semua layanan", href: filterHref({ ...f, provider: null }), active: f.provider === null },
    ...PROVIDERS.map((p) => ({ label: PROVIDER_LABEL[p], href: filterHref({ ...f, provider: p }), active: f.provider === p })),
  ];
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="per-klinik" className={`${SECTION_H2} scroll-mt-20`}>{f.provider ? PROVIDER_LABEL[f.provider] : "Yang perlu dicek"}</h2>
        {(f.provider !== null || f.attention) && <LinkTabs label="Saring" variant="pills" as="div" ariaCurrent="true" items={[{ label: "Hanya yang perlu dicek", href: filterHref({ ...f, attention: !f.attention }), active: f.attention }]} />}
      </div>
      <LinkTabs label="Layanan" variant="pills" items={items} ariaCurrent="page" />
    </>
  );
}

// What happened and what to do about it (AU-growth-vendor-20): the words are those of the clinic's own page.
const Why = ({ st }: { st: Status }) => <>{st.reasons.map((r) => <div key={r.code} className="grid gap-0.5"><p className={STRONG}>{r.text}</p><p className={FIELD_HINT}>{reasonHelp(r.code)}</p></div>)}</>;

type Line = ReturnType<typeof linesOf>[number];
const LINES: [DataColumn<Line>, ...DataColumn<Line>[]] = [
  { id: "layanan", label: "Klinik dan layanan", cell: ({ t, p }) => <Clinic t={t} service={labelOf(p.provider)} /> },
  { id: "status", label: "Status", fill: true, cell: ({ p, st }) => (
    <div className="grid justify-items-start gap-1">
      <Badge tone={st.tone} />
      <Why st={st} />
      {p.codes.length > 0 && <p className={FIELD_HINT}>Kode: {codesText(p)}</p>}
    </div>
  ) },
  // past the limit the status already names the age
  { id: "antrean", label: "Antrean", numeric: true, cell: ({ p, st }) => <>{showCount(p.open)}{p.oldestSeconds !== null && st.tone !== "alert" && <span className="block text-xs text-muted-foreground">tertua {duration(p.oldestSeconds)}</span>}</> },
  { id: "gagal-1", label: "Gagal 1 jam", numeric: true, cell: ({ p }) => failed1h(p) },
  { id: "gagal-24", label: "Gagal 24 jam", numeric: true, cell: ({ p }) => showCount(p.failed24h) },
  { id: "aktivitas", label: "Aktivitas terakhir", cell: ({ p }) => (p.lastActivity ? <WhenCell at={p.lastActivity} /> : lastActivity(p)) },
];
const LIST = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3";
function Rows({ rows, f, h }: { rows: TenantHealth[]; f: Filter; h: Health }) {
  // Without a filter the list holds only what needs a look; the whole picture is the small table below (Overview).
  const lines = linesOf(rows, workerSeen(h)).filter((l) => f.provider !== null || l.st.tone === "alert" || l.st.tone === "warning");
  return (
    <section className={LIST} aria-labelledby="per-klinik">
      <ListHead f={f} />
      {lines.length === 0 ? <p className={`m-0 text-sm ${SURFACE_CARD}`}>Tidak ada yang perlu dicek sekarang.</p> : (
        <TableOrRows
          label="Kesehatan tiap layanan"
          columns={LINES}
          rows={lines}
          rowKey={({ t, p }) => `${t.id}:${p.provider}`}
          mark={({ t, p, st }) => ({ "data-tenant": t.id, "data-provider": p.provider, "data-tone": st.tone })}
          from="64em"
          row={({ t, p, st }) => (
            <WorkRow key={`${t.id}:${p.provider}`} name={t.name ?? NO_NAME} href={`/vendor/tenant/${t.id}`} detail={labelOf(p.provider)} badge={<Badge tone={st.tone} />}>
              <Why st={st} />
              {/* Without any activity every figure is zero: the badge says it. */}
              {st.tone !== "idle" && (
                <Facts rows={[
                  ["Antrean", `${showCount(p.open)}${p.oldestSeconds !== null ? `, tertua ${duration(p.oldestSeconds)}` : ""}`],
                  ["Gagal 1 jam", failed1h(p)],
                  ["Gagal 24 jam", showCount(p.failed24h)],
                  p.codes.length > 0 && ["Kode", codesText(p)],
                  ["Aktivitas terakhir", lastActivity(p)],
                ]} />
              )}
            </WorkRow>
          )}
        />
      )}
      <Freshness at={h.at} />
    </section>
  );
}

// One line per clinic that uses at least one service, one badge per service; the clinics that use none are one number (AU-growth-vendor-31).
function Overview({ h }: { h: Health }) {
  const seen = workerSeen(h);
  const services = (t: TenantHealth) => t.providers.filter((p) => p.provider !== "clinic");
  const quiet = (p: ProviderRow) => ["idle", "none"].includes(statusOf(p, seen).tone);
  const using = h.tenants.filter((t) => t.providers.some((p) => p.provider !== "outbox" && !quiet(p)));
  const rest = h.tenants.length - using.length;
  // a quiet service is plain text: the badges that remain are the ones to read
  const badge = (p: ProviderRow) => (quiet(p) ? <span className="text-muted-foreground">Belum ada</span> : <Badge tone={statusOf(p, seen).tone} />);
  const none = rest > 0 && <p className={MUTED}>{using.length === 0 ? "Belum ada klinik yang memakai WhatsApp, SATUSEHAT, atau pembayaran." : `${rest} klinik lain belum memakai WhatsApp, SATUSEHAT, atau pembayaran.`}</p>;
  if (using.length === 0) return <SectionCard id="semua-klinik" title="Layanan tiap klinik">{none}</SectionCard>;
  const columns: [DataColumn<TenantHealth>, ...DataColumn<TenantHealth>[]] = [
    { id: "klinik", label: "Klinik", cell: (t) => <Clinic t={t} /> },
    ...PROVIDERS.map((of): DataColumn<TenantHealth> => ({ id: of, label: PROVIDER_LABEL[of], cell: (t) => {
      const p = t.providers.find((x) => x.provider === of);
      return p && <div data-service={of}>{badge(p)}{p.lastActivity && <p className={FIELD_HINT}>{when(p.lastActivity)}</p>}</div>;
    } })),
  ];
  return (
    <section className={LIST} aria-labelledby="semua-klinik">
      <h2 id="semua-klinik" className={SECTION_H2}>Layanan tiap klinik</h2>
      <TableOrRows
        label="Status layanan tiap klinik"
        columns={columns}
        rows={using}
        rowKey={(t) => t.id}
        from="64em"
        row={(t) => (
          <WorkRow key={t.id} name={t.name ?? NO_NAME} href={`/vendor/tenant/${t.id}`}>
            <Facts rows={services(t).filter((p) => !quiet(p)).map((p) => [labelOf(p.provider), badge(p)] as const)} />
          </WorkRow>
        )}
      />
      {none}
    </section>
  );
}

export function HealthView({ state }: { state: ViewState }) {
  const head = (
    <PageHead href="/vendor/kesehatan" lead="Apa yang macet atau gagal, di klinik mana, dan sejak kapan. Tanpa data pasien atau isi pesan." />
  );
  if (state.kind === "permission") return <PermissionState title="Kesehatan Sistem" href="/vendor/kesehatan" />;
  if (state.kind === "error") {
    return (
      <div className={PAGE}>
        {head}
        <StateView state={{ kind: "error", message: "Data kesehatan belum bisa dimuat.", retryHref: "/vendor/kesehatan" }} />
      </div>
    );
  }
  const dead = state.health.ops?.worker.outbox.deadLetter ?? 0;
  return (
    <div className={PAGE}>
      {head}
      <Server h={state.health} />
      {/* Never only in the small line of a figure: this work is not tried again by itself (V-25). */}
      <Attentions items={[dead > 0 && { href: filterHref({ provider: "outbox", attention: true }), goes: "Buka kliniknya", text: `${num(dead)} pekerjaan latar gagal dan tidak dicoba lagi.` }]} />
      <Summary h={state.health} attention={state.health.tenants.filter(needsAttention).length} filtered={"filter" in state && state.filter.attention} />
      {state.kind === "empty" && <><ListEmpty title="Belum ada klinik." /><Freshness at={state.health.at} /></>}
      {state.kind === "filtered-empty" && (
        <section className={LIST} aria-labelledby="per-klinik">
          <ListHead f={state.filter} />
          <ListEmpty filtered title="Tidak ada klinik untuk filter ini." action={<Link prefetch={false} href="/vendor/kesehatan" className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Hapus Filter</Link>} />
          <Freshness at={state.health.at} />
        </section>
      )}
      {state.kind === "ok" && <Rows rows={state.rows} f={state.filter} h={state.health} />}
      {state.kind === "ok" && state.filter.provider === null && !state.filter.attention && <Overview h={state.health} />}
      <ServerFacts h={state.health} />
      <Unmeasured h={state.health} />
    </div>
  );
}
