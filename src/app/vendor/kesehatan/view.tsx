// Konsol Pengelola › Kesehatan Sistem view (UX-45, PR-62; Hybrid shadcn/ui Admin Console).
import { Archive, Building2, Check, Cpu, DatabaseBackup, ScrollText, Webhook } from "lucide-react";
import Link from "next/link";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { KpiCard, KpiGrid } from "../../../components/dashboard/kpi-card";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { ListEmpty, PageHead, PermissionState, WhenCell } from "../_lib/shell";
import s from "../_lib/console.module.css";
import {
  duration, filterHref, type Filter, type Health, needsAttention, NOT_MEASURED_COPY, opsReasons, PROVIDER_LABEL, PROVIDERS, type ProviderRow, type Status,
  labelOf, showCount, statusOf, type TenantHealth, type Tone, type ViewState, when,
} from "./model";
import { reasonHelp } from "../../../modules/vendor/tenants/health";

const TONE: Record<Tone, { badgeTone: StatusTone; label: string; order: number }> = {
  alert: { badgeTone: "danger", label: "Lewat batas", order: 0 },
  warning: { badgeTone: "warning", label: "Perlu dicek", order: 1 },
  ok: { badgeTone: "success", label: "Normal", order: 2 },
  off: { badgeTone: "neutral", label: "Belum dihubungkan", order: 2 },
  idle: { badgeTone: "neutral", label: "Belum ada aktivitas", order: 2 },
  none: { badgeTone: "neutral", label: "Tidak ada data", order: 2 },
};
const NO_NAME = "Belum ada nama badan usaha";
const codesText = (p: ProviderRow) => p.codes.map((c) => `${c.code} (${c.count})`).join(", ");
const failed1h = (p: ProviderRow) =>
  p.failed1h.kind === "count" && p.attempts1h.kind === "count" && p.attempts1h.value > 0 ? `${showCount(p.failed1h)} / ${showCount(p.attempts1h)}` : showCount(p.failed1h);
// The outbox reader has no last activity: said, not "Belum ada".
const lastActivity = (p: ProviderRow) => ((p.provider === "outbox" || p.provider === "clinic") && !p.lastActivity ? "Tidak diukur" : when(p.lastActivity));

// The next step for a clinic in trouble is its own page, which every role of this page may open.
const Clinic = ({ t }: { t: TenantHealth }) => <Link prefetch={false} className={s.rowLink} href={`/vendor/tenant/${t.id}`}>{t.name ?? NO_NAME}</Link>;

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
    <section className={s.section} aria-labelledby="server" data-server>
      <div className={s.header}><h2 id="server" className={s.sectionTitle}>Server KlinikMu perlu ditangani</h2><StatusBadge tone="danger">Gangguan</StatusBadge></div>
      <ul className={`${s.facts} ${s.factsStacked} list-none`}>
        {down && (
          <li data-watch="worker">
            <p className={s.cardTitle}>{w?.snap.lastBeatAt ? `Proses latar belakang berhenti, tanda terakhir ${when(w.snap.lastBeatAt)}` : "Proses latar belakang belum pernah berjalan"}</p>
            <p className={s.boxMuted}>Pengingat WhatsApp, SATUSEHAT, dan pemberitahuan semua klinik tidak terkirim. Minta pengelola server menjalankan proses latar belakang lagi.</p>
          </li>
        )}
        {lost && (
          <li data-watch="backup">
            <p className={s.cardTitle}>{b?.snap.lastAt ? `Cadangan data terlambat, terakhir ${when(b.snap.lastAt)}` : "Belum ada cadangan data"}</p>
            <p className={s.boxMuted}>Bila server rusak sekarang, {b?.snap.lastAt ? "perubahan sejak saat itu bisa hilang" : "data semua klinik bisa hilang"}. Minta pengelola server menjalankan dan memeriksa cadangan.</p>
          </li>
        )}
      </ul>
    </section>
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
        note={`${worker.check.reasons.length > 0 ? `${opsReasons(worker.check).join(". ")}. ` : ""}Tanda terakhir ${when(worker.snap.lastBeatAt)}. Pekerjaan menunggu ${num(worker.outbox.pending)}${worker.outbox.oldestPendingSeconds !== null ? `, tertua ${duration(worker.outbox.oldestPendingSeconds)}` : ""}${worker.outbox.deadLetter > 0 ? `, ${num(worker.outbox.deadLetter)} gagal, percobaan habis` : ""}.`}
        trend={<span><Badge tone={worker.check.status === "ok" ? "ok" : "alert"} /></span>} />
    ),
    backup?.snap.lastAt && (
      <KpiCard key="backup" id="backup_age" icon={DatabaseBackup} subject="goods" label="Umur cadangan data" value={backup.snap.ageSeconds === null ? "Tidak diketahui" : duration(backup.snap.ageSeconds)}
        note={`Terakhir ${when(backup.snap.lastAt)}. ${backup.check.status === "ok" ? "Dalam batas." : `${opsReasons(backup.check).join(". ")}.`}`} trend={backup.check.status === "degraded" && <span><Look /></span>} />
    ),
    audit && (
      <KpiCard key="audit" id="audit_check" icon={ScrollText} subject="main" label="Log audit" value={audit.snap.broken > 0 ? `${num(audit.snap.broken)} rusak` : "Utuh"}
        note={`${audit.check.reasons.length > 0 ? `${opsReasons(audit.check).join(". ")}. ` : ""}${audit.snap.broken > 0 ? "Kliniknya bertanda Gangguan di daftar klinik. " : ""}${num(audit.snap.clinics)} klinik diperiksa, paling lama ${when(audit.snap.checkedAt)}. ${audit.snap.copiedAt ? `Salinan ${when(audit.snap.copiedAt)}.` : "Salinan di luar server belum diatur."}`}
        trend={audit.check.status === "degraded" && <span><Look /></span>} />
    ),
    h.platform.walReadable && (
      <KpiCard key="wal" id="wal_archive" icon={Archive} subject="goods" label="Arsip database terakhir" value={when(h.platform.walArchivedAt)}
        note={`${h.platform.walFailedAt ? `Gagal terakhir ${when(h.platform.walFailedAt)}. ` : ""}Batas data yang bisa hilang bila server rusak: perubahan setelah waktu ini.`} />
    ),
  ].filter(Boolean);
  return (
    <section aria-label="Ringkasan">
      <KpiGrid label="Ringkasan kesehatan" cols={cards.length <= 4 ? (cards.length as 2 | 3 | 4) : 3}>{cards}</KpiGrid>
    </section>
  );
}

// When the figures were read and what counts as over the limit: the foot of the list.
function Freshness({ at }: { at: string }) {
  return (
    <p className={s.help}>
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
    <section className={s.section} aria-labelledby="belum-terpantau">
      <h2 id="belum-terpantau" className={s.sectionTitle}>Belum terpantau</h2>
      <dl className={`${s.facts} ${s.factsStacked}`}>
        {items.map((i) => <div key={i.key} data-metric={i.key} data-state="not_measured"><dt>{i.label}</dt><dd>{i.why}</dd></div>)}
      </dl>
    </section>
  );
}

// The head of the list card: title, the one switch at the right, then the provider tabs.
function ListHead({ f }: { f: Filter }) {
  const items = [
    { label: "Semua layanan", href: filterHref({ ...f, provider: null }), active: f.provider === null },
    ...PROVIDERS.map((p) => ({ label: PROVIDER_LABEL[p], href: filterHref({ ...f, provider: p }), active: f.provider === p })),
  ];
  return (
    <>
      <div className={s.sectionHead}>
        <h2 id="per-klinik" className={s.sectionTitle}>{f.provider ? PROVIDER_LABEL[f.provider] : "Yang perlu dicek"}</h2>
        {(f.provider !== null || f.attention) && <Link
          prefetch={false}
          href={filterHref({ ...f, attention: !f.attention })}
          aria-current={f.attention ? "true" : undefined}
          className={f.attention ? s.chipOn : s.plain}
        >
          {f.attention && <Check aria-hidden="true" className="size-4" />}
          Hanya yang perlu dicek
        </Link>}
      </div>
      <nav aria-label="Saring" className="grid min-w-0">
        {/* Compact: one scrolling row instead of three wrapped rows inside the track. */}
        <LinkTabs label="Layanan" items={items} ariaCurrent="page" className="max-[1100px]:w-full max-[1100px]:flex-nowrap max-[1100px]:overflow-x-auto max-[1100px]:*:shrink-0" />
      </nav>
    </>
  );
}

// What happened and what to do about it (AU-growth-vendor-20): the words are those of the clinic's own page.
const Why = ({ st }: { st: Status }) => <>{st.reasons.map((r) => <div key={r.code} className="grid gap-0.5"><p className="m-0 text-sm font-medium">{r.text}</p><p className={s.help}>{reasonHelp(r.code)}</p></div>)}</>;

const NUM = `${s.num} whitespace-nowrap [overflow-wrap:normal]!`;
function Rows({ rows, f, h }: { rows: TenantHealth[]; f: Filter; h: Health }) {
  // Without a filter the list holds only what needs a look; the whole picture is the small table below (Overview).
  const lines = linesOf(rows, workerSeen(h)).filter((l) => f.provider !== null || l.st.tone === "alert" || l.st.tone === "warning");
  if (lines.length === 0) {
    return (
      <section className={s.section} aria-labelledby="per-klinik">
        <ListHead f={f} />
        <p className={s.boxText}>Tidak ada yang perlu dicek sekarang.</p>
        <Freshness at={h.at} />
      </section>
    );
  }
  return (
    <section className={s.section} aria-labelledby="per-klinik">
      <ListHead f={f} />
      <div className={s.tableWrap} role="region" aria-label="Kesehatan tiap layanan" tabIndex={0}>
        <table className={`${s.table} [&_:is(th,td)]:px-2.5!`}>
          <caption className="sr-only">Kesehatan tiap layanan</caption>
          <thead>
            <tr>
              <th scope="col">Layanan dan klinik</th>
              <th scope="col">Status</th>
              <th scope="col" className={NUM}>Antrean</th>
              <th scope="col" className={NUM}>Gagal 1 jam</th>
              <th scope="col" className={NUM}>Gagal 24 jam</th>
              <th scope="col">Aktivitas terakhir</th>
            </tr>
          </thead>
          <tbody>
            {lines.map(({ t, p, st }) => (
              <tr key={`${t.id}:${p.provider}`} data-tenant={t.id} data-provider={p.provider} data-tone={st.tone}>
                <th scope="row" className="min-w-36!">
                  {labelOf(p.provider)}
                  <p className={s.help}><Clinic t={t} /></p>
                </th>
                <td className="min-w-60">
                  <div className="grid justify-items-start gap-1">
                    <Badge tone={st.tone} />
                    <Why st={st} />
                    {p.codes.length > 0 && <p className={s.help}>Kode: {codesText(p)}</p>}
                  </div>
                </td>
                <td className={NUM}>
                  {showCount(p.open)}
                  {/* past the limit the status already names the age */}
                  {p.oldestSeconds !== null && st.tone !== "alert" && <p className={`${s.help} whitespace-normal`}>tertua {duration(p.oldestSeconds)}</p>}
                </td>
                <td className={NUM}>{failed1h(p)}</td>
                <td className={NUM}>{showCount(p.failed24h)}</td>
                <td>{p.lastActivity ? <WhenCell at={p.lastActivity} /> : lastActivity(p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className={s.cards} aria-label="Kesehatan tiap layanan">
        {lines.map(({ t, p, st }) => (
          <li key={`${t.id}:${p.provider}`} className={s.card}>
            <div className={s.rowHead}>
              <div className="min-w-0">
                <p className={s.cardTitle}>{labelOf(p.provider)}</p>
                <p className={s.help}><Clinic t={t} /></p>
              </div>
              <div className="shrink-0"><Badge tone={st.tone} /></div>
            </div>
            <Why st={st} />
            {/* Without any activity every figure is zero: the badge says it. */}
            {st.tone !== "idle" && (
              <dl className={s.pairs}>
                <div><dt>Antrean</dt><dd>{showCount(p.open)}{p.oldestSeconds !== null && `, tertua ${duration(p.oldestSeconds)}`}</dd></div>
                <div><dt>Gagal 1 jam</dt><dd>{failed1h(p)}</dd></div>
                <div><dt>Gagal 24 jam</dt><dd>{showCount(p.failed24h)}</dd></div>
                {p.codes.length > 0 && <div><dt>Kode</dt><dd>{codesText(p)}</dd></div>}
                <div><dt>Aktivitas terakhir</dt><dd>{lastActivity(p)}</dd></div>
              </dl>
            )}
          </li>
        ))}
      </ul>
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
  const badge = (p: ProviderRow) => (quiet(p) ? <span className={s.boxMuted}>Belum ada</span> : <Badge tone={statusOf(p, seen).tone} />);
  const none = rest > 0 && <p className={s.boxMuted}>{using.length === 0 ? "Belum ada klinik yang memakai WhatsApp, SATUSEHAT, atau pembayaran." : `${rest} klinik lain belum memakai WhatsApp, SATUSEHAT, atau pembayaran.`}</p>;
  if (using.length === 0) return <section className={s.section} aria-labelledby="semua-klinik"><h2 id="semua-klinik" className={s.sectionTitle}>Layanan tiap klinik</h2><div className={s.box}>{none}</div></section>;
  return (
    <section className={s.section} aria-labelledby="semua-klinik">
      <h2 id="semua-klinik" className={s.sectionTitle}>Layanan tiap klinik</h2>
      <div className={s.tableWrap} role="region" aria-label="Status layanan tiap klinik" tabIndex={0}>
        <table className={`${s.table} [&_:is(th,td)]:px-2.5!`}>
          <caption className="sr-only">Status layanan tiap klinik</caption>
          <thead>
            <tr><th scope="col">Klinik</th>{PROVIDERS.map((p) => <th key={p} scope="col" className="whitespace-normal!">{PROVIDER_LABEL[p]}</th>)}</tr>
          </thead>
          <tbody>
            {using.map((t) => (
              <tr key={t.id}>
                <th scope="row" className="min-w-0!"><Clinic t={t} /></th>
                {services(t).map((p) => (
                  <td key={p.provider} data-service={p.provider}>
                    {badge(p)}
                    {p.lastActivity && <p className={s.help}>{when(p.lastActivity)}</p>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className={s.cards} aria-label="Status layanan tiap klinik">
        {using.map((t) => (
          <li key={t.id} className={s.card}>
            <p className={s.cardTitle}><Clinic t={t} /></p>
            <dl className={s.pairs}>
              {services(t).filter((p) => !quiet(p)).map((p) => <div key={p.provider}><dt>{labelOf(p.provider)}</dt><dd>{badge(p)}</dd></div>)}
            </dl>
          </li>
        ))}
      </ul>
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
      <div className={s.page}>
        {head}
        <div className={s.box} role="alert">
          <p className={s.boxText}>Data kesehatan belum dapat dimuat.</p>
          <Link prefetch={false} href="/vendor/kesehatan" className={s.plain}>Coba Lagi</Link>
        </div>
      </div>
    );
  }
  return (
    <div className={s.page}>
      {head}
      <Server h={state.health} />
      <Summary h={state.health} attention={state.health.tenants.filter(needsAttention).length} filtered={"filter" in state && state.filter.attention} />
      {state.kind === "empty" && <><ListEmpty title="Belum ada klinik." /><Freshness at={state.health.at} /></>}
      {state.kind === "filtered-empty" && (
        <section className={s.section} aria-labelledby="per-klinik">
          <ListHead f={state.filter} />
          <ListEmpty filtered title="Tidak ada klinik untuk filter ini." action={<Link prefetch={false} href="/vendor/kesehatan" className={s.plain}>Hapus Filter</Link>} />
          <Freshness at={state.health.at} />
        </section>
      )}
      {state.kind === "ok" && <Rows rows={state.rows} f={state.filter} h={state.health} />}
      {state.kind === "ok" && state.filter.provider === null && !state.filter.attention && <Overview h={state.health} />}
      <Unmeasured h={state.health} />
    </div>
  );
}
