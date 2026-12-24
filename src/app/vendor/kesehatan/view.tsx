// Konsol Pengelola › Kesehatan Sistem view (UX-45, PR-62; Hybrid shadcn/ui Admin Console).
import { Archive, Building2, Check, Cpu, DatabaseBackup, TriangleAlert, Webhook } from "lucide-react";
import Link from "next/link";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { Attention, ListEmpty, PageHead, PermissionState } from "../_lib/shell";
import s from "../_lib/console.module.css";
import {
  duration, filterHref, type Filter, type Health, needsAttention, NOT_MEASURED_COPY, opsReasons, PROVIDER_LABEL, PROVIDERS, type ProviderRow,
  showCount, statusOf, type TenantHealth, type Tone, type ViewState, when,
} from "./model";

const TONE: Record<Tone, { badgeTone: StatusTone; label: string; order: number }> = {
  alert: { badgeTone: "danger", label: "Lewat batas", order: 0 },
  warning: { badgeTone: "warning", label: "Perlu dicek", order: 1 },
  ok: { badgeTone: "success", label: "Normal", order: 2 },
  idle: { badgeTone: "neutral", label: "Belum ada aktivitas", order: 2 },
  none: { badgeTone: "neutral", label: "Tidak ada data", order: 2 },
};
const NO_NAME = "Belum ada nama badan usaha";
const codesText = (p: ProviderRow) => p.codes.map((c) => `${c.code} (${c.count})`).join(", ");
const failed1h = (p: ProviderRow) =>
  p.failed1h.kind === "count" && p.attempts1h.kind === "count" && p.attempts1h.value > 0 ? `${showCount(p.failed1h)} / ${showCount(p.attempts1h)}` : showCount(p.failed1h);
// The outbox reader has no last activity: said, not "Belum ada".
const lastActivity = (p: ProviderRow) => (p.provider === "outbox" && !p.lastActivity ? "Tidak diukur" : when(p.lastActivity));

function Badge({ tone }: { tone: Tone }) {
  return <StatusBadge tone={TONE[tone].badgeTone}>{TONE[tone].label}</StatusBadge>;
}

// Every row of the page, with its status; what needs a look comes first, the rest keeps its order (clinic, then provider).
const linesOf = (tenants: TenantHealth[], workerSeen: boolean) =>
  tenants.flatMap((t) => t.providers.map((p) => ({ t, p, st: statusOf(p, workerSeen) }))).sort((a, b) => TONE[a.st.tone].order - TONE[b.st.tone].order);
const workerSeen = (h: Health) => Boolean(h.ops?.worker);

function Summary({ h, attention, filtered }: { h: Health; attention: number; filtered: boolean }) {
  const lines = linesOf(h.tenants, workerSeen(h));
  const over = lines.filter((l) => l.st.tone === "alert").length;
  return (
    <>
      {attention > 0 && (
        <Attention href={filtered ? undefined : filterHref({ provider: null, attention: true })} goes="Tampilkan yang perlu dicek">
          {attention} klinik perlu dicek
        </Attention>
      )}
      <section aria-labelledby="ringkasan">
        <h2 id="ringkasan" className="sr-only">Ringkasan</h2>
        <ul className={`${s.kpiGrid} ${s.kpiFill}`} aria-label="Ringkasan kesehatan">
          <li className={s.kpiCard} data-metric="clinics">
            <p className={s.kpiLabel}>Klinik dipantau <Building2 aria-hidden="true" /></p>
            <p className={s.kpiValue}>{showCount({ kind: "count", value: h.tenants.length })}</p>
            <p className={s.kpiSub}>{PROVIDERS.length} layanan tiap klinik</p>
          </li>
          <li className={s.kpiCard} data-metric="over_limit">
            <p className={s.kpiLabel}>Lewat batas <TriangleAlert aria-hidden="true" /></p>
            <p className={s.kpiValue}>{showCount({ kind: "count", value: over })}</p>
            <p className={s.kpiSub}>dari {showCount({ kind: "count", value: lines.length })} layanan yang dipantau</p>
          </li>
          <li className={s.kpiCard} data-metric="unrouted">
            <p className={s.kpiLabel}>Pesan masuk tanpa tujuan <Webhook aria-hidden="true" /></p>
            <p className={s.kpiValue}>{showCount(h.platform.unrouted)}</p>
            <p className={s.kpiSub}>24 jam terakhir</p>
          </li>
          {h.ops?.worker && (
            <li className={s.kpiCard} data-metric="worker_heartbeat" data-state={h.ops.worker.check.status}>
              <p className={s.kpiLabel}>{NOT_MEASURED_COPY.worker_heartbeat.label} <Cpu aria-hidden="true" /></p>
              {h.ops.worker.snap.beatAgeSeconds !== null && <p className={s.kpiValue}>{duration(h.ops.worker.snap.beatAgeSeconds)} lalu</p>}
              <Badge tone={h.ops.worker.check.status === "ok" ? "ok" : "alert"} />
              <p className={s.kpiSub}>
                {h.ops.worker.check.reasons.length > 0 && `${opsReasons(h.ops.worker.check).join(". ")}. `}
                Tanda terakhir {when(h.ops.worker.snap.lastBeatAt)}. Pekerjaan menunggu {showCount({ kind: "count", value: h.ops.worker.outbox.pending })}
                {h.ops.worker.outbox.oldestPendingSeconds !== null && `, tertua ${duration(h.ops.worker.outbox.oldestPendingSeconds)}`}
                {h.ops.worker.outbox.deadLetter > 0 && `, ${showCount({ kind: "count", value: h.ops.worker.outbox.deadLetter })} gagal, percobaan habis`}.
              </p>
            </li>
          )}
          {h.ops?.backup && (
            <li className={s.kpiCard} data-metric="backup_age" data-state={h.ops.backup.check.status}>
              <p className={s.kpiLabel}>{NOT_MEASURED_COPY.backup_age.label} <DatabaseBackup aria-hidden="true" /></p>
              {h.ops.backup.snap.ageSeconds !== null && <p className={s.kpiValue}>{duration(h.ops.backup.snap.ageSeconds)}</p>}
              {h.ops.backup.check.status === "degraded" && <StatusBadge tone="danger">Perlu dicek</StatusBadge>}
              <p className={s.kpiSub}>
                Terakhir {when(h.ops.backup.snap.lastAt)}.{" "}
                {h.ops.backup.check.status === "off" ? "Batas umur cadangan belum diatur." : h.ops.backup.check.status === "ok" ? "Dalam batas." : `${opsReasons(h.ops.backup.check).join(". ")}.`}
              </p>
            </li>
          )}
          {h.platform.walReadable && (
            <li className={s.kpiCard} data-metric="wal_archive" data-state="value">
              <p className={s.kpiLabel}>Arsip database terakhir <Archive aria-hidden="true" /></p>
              <p className={s.kpiWords}>{when(h.platform.walArchivedAt)}</p>
              <p className={s.kpiSub}>
                {h.platform.walFailedAt && `Gagal terakhir ${when(h.platform.walFailedAt)}. `}
                Batas data yang bisa hilang bila server rusak: perubahan setelah waktu ini.
              </p>
            </li>
          )}
        </ul>
      </section>
    </>
  );
}

// When the figures were read and what counts as over the limit: the foot of the list.
function Freshness({ at }: { at: string }) {
  return (
    <p className={s.help}>
      Diperbarui {when(at)}. Batas peringatan: antrean menunggu lebih dari 15 menit, atau lebih dari 5% kiriman SATUSEHAT gagal dalam 1 jam.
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
                <th scope="row">
                  {PROVIDER_LABEL[p.provider]}
                  <p className={s.help}>{t.name ?? NO_NAME}</p>
                </th>
                <td>
                  <div className="grid justify-items-start gap-1">
                    <Badge tone={st.tone} />
                    {st.reasons.map((r) => <p key={r} className={s.help}>{r}</p>)}
                    {p.codes.length > 0 && <p className={s.help}>Kode: {codesText(p)}</p>}
                  </div>
                </td>
                <td className={NUM}>
                  {showCount(p.open)}
                  {p.oldestSeconds !== null && <p className={`${s.help} whitespace-normal`}>tertua {duration(p.oldestSeconds)}</p>}
                </td>
                <td className={NUM}>{failed1h(p)}</td>
                <td className={NUM}>{showCount(p.failed24h)}</td>
                <td>{lastActivity(p)}</td>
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
                <p className={s.cardTitle}>{PROVIDER_LABEL[p.provider]}</p>
                <p className={s.help}>{t.name ?? NO_NAME}</p>
              </div>
              <div className="shrink-0"><Badge tone={st.tone} /></div>
            </div>
            {st.reasons.map((r) => <p key={r} className={s.help}>{r}</p>)}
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

// One line per clinic, one badge per service: the whole picture without a row for every quiet service.
function Overview({ h }: { h: Health }) {
  const seen = workerSeen(h);
  // a quiet service is plain text: the badges that remain are the ones to read
  const badge = (p: ProviderRow) => {
    const { tone } = statusOf(p, seen);
    return tone === "idle" || tone === "none" ? <span className={s.boxMuted}>{TONE[tone].label}</span> : <Badge tone={tone} />;
  };
  return (
    <section className={s.section} aria-labelledby="semua-klinik">
      <h2 id="semua-klinik" className={s.sectionTitle}>Semua klinik</h2>
      <div className={s.tableWrap} role="region" aria-label="Status layanan tiap klinik" tabIndex={0}>
        <table className={`${s.table} [&_:is(th,td)]:px-2.5!`}>
          <caption className="sr-only">Status layanan tiap klinik</caption>
          <thead>
            <tr><th scope="col">Klinik</th>{PROVIDERS.map((p) => <th key={p} scope="col">{PROVIDER_LABEL[p]}</th>)}</tr>
          </thead>
          <tbody>
            {h.tenants.map((t) => (
              <tr key={t.id}>
                <th scope="row">{t.name ?? NO_NAME}</th>
                {t.providers.map((p) => (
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
        {h.tenants.map((t) => (
          <li key={t.id} className={s.card}>
            <p className={s.cardTitle}>{t.name ?? NO_NAME}</p>
            <dl className={s.pairs}>
              {t.providers.map((p) => <div key={p.provider}><dt>{PROVIDER_LABEL[p.provider]}</dt><dd>{badge(p)}</dd></div>)}
            </dl>
          </li>
        ))}
      </ul>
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
