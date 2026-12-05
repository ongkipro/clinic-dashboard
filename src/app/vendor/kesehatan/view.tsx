// Konsol Vendor › Kesehatan Platform view (UX-45, PR-62; Hybrid shadcn/ui Admin Console).
import { Check } from "lucide-react";
import Link from "next/link";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { PermissionState } from "../_lib/shell";
import s from "../_lib/console.module.css";
import {
  type Count, duration, filterHref, type Filter, type Health, needsAttention, NOT_MEASURED_COPY, opsReasons, type Provider, PROVIDER_LABEL, PROVIDERS,
  type ProviderRow, showCount, showFailed, statusOf, type TenantHealth, type Tone, type ViewState, when,
} from "./model";

const TONE: Record<Tone, { badgeTone: StatusTone; label: string }> = {
  ok: { badgeTone: "success", label: "Normal" },
  warning: { badgeTone: "warning", label: "Perlu dicek" },
  alert: { badgeTone: "danger", label: "Lewat ambang" },
  none: { badgeTone: "neutral", label: "Tidak ada data" },
};
const age = (sec: number | null) => (sec === null ? "—" : duration(sec));
const codesText = (p: ProviderRow) => (p.codes.length ? p.codes.map((c) => `${c.code} (${c.count})`).join(", ") : "—");
const rate = (p: Provider, failed: Count, tried: Count) => (failed.kind === "count" && tried.kind === "count" && tried.value > 0 ? `${showCount(failed)} / ${showCount(tried)}` : showFailed(p, failed));

function Badge({ tone }: { tone: Tone }) {
  return <StatusBadge tone={TONE[tone].badgeTone}>{TONE[tone].label}</StatusBadge>;
}

function Summary({ h, attention }: { h: Health; attention: number }) {
  return (
    <section className={s.section} aria-labelledby="ringkasan">
      <h2 id="ringkasan" className={s.sectionTitle}>Ringkasan</h2>
      {attention > 0 && (
        <p className={s.warnNotice} role="status">
          {attention} klinik perlu dicek.{" "}
          <Link prefetch={false} className={s.inlineLink} href={filterHref({ provider: null, attention: true })}>
            Tampilkan yang perlu dicek
          </Link>
        </p>
      )}
      <ul className={`${s.cards} ${s.cardsAlways} ${s.cardsThree}`} aria-label="Ringkasan kesehatan">
        {h.notMeasured.map((k) => (
          <li key={k} className={s.card} data-metric={k} data-state="not_measured">
            <p className={s.cardTitle}>{NOT_MEASURED_COPY[k].label}</p>
            <p className={s.boxText}><StatusBadge tone="neutral">Belum terpantau</StatusBadge></p>
            <p className={s.boxMuted}>{NOT_MEASURED_COPY[k].why}.</p>
          </li>
        ))}
        {h.ops?.worker && (
          <li className={s.card} data-metric="worker_heartbeat" data-state={h.ops.worker.check.status}>
            <p className={s.cardTitle}>Detak worker</p>
            <p className={s.boxText}>
              <StatusBadge tone={h.ops.worker.check.status === "ok" ? "success" : "danger"}>{h.ops.worker.check.status === "ok" ? "Normal" : "Lewat ambang"}</StatusBadge>
            </p>
            <p className={s.boxMuted}>
              Terakhir {when(h.ops.worker.snap.lastBeatAt)} ({age(h.ops.worker.snap.beatAgeSeconds)} lalu). Antrean event {showCount({ kind: "count", value: h.ops.worker.outbox.pending })}
              {h.ops.worker.outbox.oldestPendingSeconds !== null && `, tertua ${duration(h.ops.worker.outbox.oldestPendingSeconds)}`}
              {h.ops.worker.outbox.deadLetter > 0 && `, ${showCount({ kind: "count", value: h.ops.worker.outbox.deadLetter })} habis percobaan`}.
            </p>
            {h.ops.worker.check.reasons.length > 0 && <p className={s.boxMuted}>{opsReasons(h.ops.worker.check).join("; ")}.</p>}
          </li>
        )}
        {h.ops?.backup && (
          <li className={s.card} data-metric="backup_age" data-state={h.ops.backup.check.status}>
            <p className={s.cardTitle}>Umur backup</p>
            <p className={s.boxText}>{age(h.ops.backup.snap.ageSeconds)}</p>
            <p className={s.boxMuted}>
              Terakhir {when(h.ops.backup.snap.lastAt)}.{" "}
              {h.ops.backup.check.status === "off" ? "Batas umur backup belum diatur." : h.ops.backup.check.status === "ok" ? "Dalam batas." : `${opsReasons(h.ops.backup.check).join("; ")}.`}
            </p>
          </li>
        )}
        <li className={s.card} data-metric="wal_archive" data-state={h.platform.walReadable ? "value" : "not_measured"}>
          <p className={s.cardTitle}>Arsip WAL terakhir</p>
          {h.platform.walReadable ? (
            <>
              <p className={s.boxText}>{when(h.platform.walArchivedAt)}</p>
              {h.platform.walFailedAt && <p className={s.boxMuted}>Gagal terakhir {when(h.platform.walFailedAt)}</p>}
            </>
          ) : <p className={s.boxText}><StatusBadge tone="neutral">Belum terpantau</StatusBadge></p>}
          <p className={s.boxMuted}>Sinyal RPO, bukan umur backup.</p>
        </li>
        <li className={s.card} data-metric="unrouted">
          <p className={s.cardTitle}>Webhook Meta tanpa tujuan</p>
          <p className={s.kpiValue}>{showCount(h.platform.unrouted)}</p>
          <p className={s.boxMuted}>24 jam terakhir</p>
        </li>
      </ul>
    </section>
  );
}

function Filters({ f }: { f: Filter }) {
  const items = [
    { label: "Semua penyedia", href: filterHref({ ...f, provider: null }), active: f.provider === null },
    ...PROVIDERS.map((p) => ({ label: PROVIDER_LABEL[p], href: filterHref({ ...f, provider: p }), active: f.provider === p })),
  ];
  return (
    <nav aria-label="Saring" className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      {/* Compact: one scrolling row instead of three wrapped rows inside the track. */}
      <LinkTabs label="Penyedia" items={items} ariaCurrent="page" className="max-[699px]:w-full max-[699px]:flex-nowrap max-[699px]:overflow-x-auto max-[699px]:*:shrink-0" />
      <Link
        prefetch={false}
        href={filterHref({ ...f, attention: !f.attention })}
        aria-current={f.attention ? "true" : undefined}
        className={f.attention ? s.chipOn : s.plain}
      >
        {f.attention && <Check aria-hidden="true" className="size-4" />}
        Hanya yang perlu dicek
      </Link>
    </nav>
  );
}

function Rows({ rows, f }: { rows: TenantHealth[]; f: Filter }) {
  const lines = rows.flatMap((t) => t.providers.map((p) => ({ t, p, st: statusOf(p) })));
  return (
    <section className={s.section} aria-labelledby="per-klinik">
      <h2 id="per-klinik" className={s.sectionTitle}>Per klinik dan penyedia</h2>
      <Filters f={f} />
      <div className={s.tableWrap} role="region" aria-label="Kesehatan per klinik dan penyedia" tabIndex={0}>
        <table className={s.table}>
          <caption className="sr-only">Kesehatan per klinik dan penyedia</caption>
          <thead>
            <tr>
              <th scope="col">Klinik</th>
              <th scope="col">Penyedia</th>
              <th scope="col">Status</th>
              <th scope="col" className={`${s.num} whitespace-nowrap [overflow-wrap:normal]!`}>Antrean</th>
              <th scope="col" className={`${s.num} whitespace-nowrap [overflow-wrap:normal]!`}>Tertua</th>
              <th scope="col" className={`${s.num} whitespace-nowrap [overflow-wrap:normal]!`}>Gagal 1 jam</th>
              <th scope="col" className={`${s.num} whitespace-nowrap [overflow-wrap:normal]!`}>Gagal 24 jam</th>
              <th scope="col" className="whitespace-nowrap [overflow-wrap:normal]!">Kode</th>
              <th scope="col" className="[overflow-wrap:break-word]!">Aktivitas terakhir</th>
            </tr>
          </thead>
          <tbody>
            {lines.map(({ t, p, st }) => (
              <tr key={`${t.id}:${p.provider}`} data-tenant={t.id} data-provider={p.provider} data-tone={st.tone}>
                <th scope="row" className={`${s.cellPlain} [overflow-wrap:break-word]!`}>{t.name ?? "Belum ada nama badan usaha"}</th>
                <td className="[overflow-wrap:break-word]!">{PROVIDER_LABEL[p.provider]}</td>
                <td>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={st.tone} />
                    {st.reasons.map((r) => <span key={r} className={s.help}>{r}</span>)}
                  </div>
                </td>
                <td className={`${s.num} whitespace-nowrap [overflow-wrap:normal]!`}>{showCount(p.open)}</td>
                <td className={`${s.num} whitespace-nowrap [overflow-wrap:normal]!`}>{age(p.oldestSeconds)}</td>
                <td className={`${s.num} whitespace-nowrap [overflow-wrap:normal]!`}>{rate(p.provider, p.failed1h, p.attempts1h)}</td>
                <td className={`${s.num} whitespace-nowrap [overflow-wrap:normal]!`}>{showFailed(p.provider, p.failed24h)}</td>
                <td className="[overflow-wrap:break-word]!">{codesText(p)}</td>
                <td className="[overflow-wrap:break-word]!">{when(p.lastActivity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className={s.cards} aria-label="Kesehatan per klinik dan penyedia">
        {lines.map(({ t, p, st }) => (
          <li key={`${t.id}:${p.provider}`} className={s.card}>
            <p className={s.cardTitle}>{PROVIDER_LABEL[p.provider]}</p>
            <p className={s.help}>{t.name ?? "Belum ada nama badan usaha"}</p>
            <p className={s.boxText}><Badge tone={st.tone} /> {st.reasons.join("; ")}</p>
            <dl className={s.pairs}>
              <div><dt>Antrean</dt><dd>{showCount(p.open)}</dd></div>
              <div><dt>Tertua</dt><dd>{age(p.oldestSeconds)}</dd></div>
              <div><dt>Gagal 1 jam</dt><dd>{rate(p.provider, p.failed1h, p.attempts1h)}</dd></div>
              <div><dt>Gagal 24 jam</dt><dd>{showFailed(p.provider, p.failed24h)}</dd></div>
              <div><dt>Kode</dt><dd>{codesText(p)}</dd></div>
              <div><dt>Aktivitas terakhir</dt><dd>{when(p.lastActivity)}</dd></div>
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HealthView({ state }: { state: ViewState }) {
  const head = (
    <div className="grid gap-1">
      <h1 className={s.title}>Kesehatan Platform</h1>
      <p className={s.lead}>Antrean, kegagalan dan aktivitas per klinik dan penyedia — hanya jumlah, umur dan kode; tanpa data pasien atau isi pesan.</p>
      {"health" in state && (
        <p className={s.help}>
          Diperbarui {when(state.health.at)}. Ambang OBS-4: antrean tertua &gt; 15 menit, kegagalan SATUSEHAT &gt; 5% per jam.
        </p>
      )}
    </div>
  );
  const attention = "health" in state ? state.health.tenants.filter(needsAttention).length : 0;
  switch (state.kind) {
    case "permission":
      return <PermissionState title="Kesehatan Platform" href="/vendor/kesehatan" />;
    case "error":
      return (
        <div className={s.page}>
          {head}
          <div className={s.box} role="alert">
            <p className={s.boxText}>Data kesehatan belum dapat dimuat.</p>
            <Link prefetch={false} href="/vendor/kesehatan" className={s.plain}>Coba Lagi</Link>
          </div>
        </div>
      );
    case "empty":
      return (
        <div className={s.page}>
          {head}
          <Summary h={state.health} attention={attention} />
          <div className={s.box} role="status"><p className={s.boxText}>Belum ada klinik.</p></div>
        </div>
      );
    case "filtered-empty":
      return (
        <div className={s.page}>
          {head}
          <Summary h={state.health} attention={attention} />
          <section className={s.section} aria-labelledby="per-klinik">
            <h2 id="per-klinik" className={s.sectionTitle}>Per klinik dan penyedia</h2>
            <Filters f={state.filter} />
            <div className={s.box} role="status">
              <p className={s.boxText}>Tidak ada klinik untuk filter ini.</p>
              <Link prefetch={false} href="/vendor/kesehatan" className={s.plain}>Hapus Filter</Link>
            </div>
          </section>
        </div>
      );
    case "ok":
      return (
        <div className={s.page}>
          {head}
          <Summary h={state.health} attention={attention} />
          <Rows rows={state.rows} f={state.filter} />
        </div>
      );
  }
}
