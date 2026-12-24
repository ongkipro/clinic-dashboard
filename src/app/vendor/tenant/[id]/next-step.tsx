// The first card of a clinic's record: what stands still, why, and the one thing to do about it (VENDOR-PLAN 3). Pure: the page gives the
// answer of vendor_console_tenant_detail. A clinic that is not open yet has its step here too; the invitation itself is TenantActions.
import Link from "next/link";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { HEALTH, isOurs, orderedBlockers, reasonHelp, reasonWords, stageView, STILL_DAYS } from "../../../../modules/vendor/tenants/health";
import type { TenantDetail } from "../../../../modules/vendor/tenants/tenants";
import { usedWords, wibDay } from "../tenant-list";
import s from "../../_lib/console.module.css";

const N = new Intl.NumberFormat("id-ID");

export function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  return (
    <div className="grid gap-1">
      <p className={s.boxText}>{done} dari {total} selesai</p>
      <progress className="h-2 w-full overflow-hidden rounded-full [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary" value={done} max={total} aria-label={label} />
    </div>
  );
}

function Card({ title, badge, children }: { title: string; badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={s.section} aria-labelledby="langkah">
      <div className={s.header}>
        <h2 id="langkah" className={s.sectionTitle}>{title}</h2>
        {badge}
      </div>
      <div className={s.box}>{children}</div>
    </section>
  );
}

export function NextStep({ t, waiting, may }: { t: TenantDetail; waiting: string | null; may: { onboarding: boolean; health: boolean; integrations: boolean } }) {
  // An open request of two people comes first: nothing else moves the clinic's status meanwhile.
  const request = waiting && <p className={s.warnNotice}>{waiting} <a className={s.inlineLink} href="#siklus">Lihat pengajuannya</a></p>;
  if (t.stage && t.state === "onboarding") {
    const v = stageView(t.stage);
    const open = orderedBlockers(t.stage.blockers);
    return (
      <Card title="Langkah Berikutnya" badge={<StatusBadge tone={v.tone}>{v.word}</StatusBadge>}>
        {request}
        {v.total !== null && v.done !== null && <Progress done={v.done} total={v.total} label="Kemajuan penyiapan" />}
        <p className={s.boxText}><strong>Menunggu {v.turn}:</strong> {v.next}</p>
        {open.length > 1 && <p className={s.boxMuted}>Masih terbuka: {N.format(open.filter((b) => !isOurs(b)).length)} di klinik, {N.format(open.filter(isOurs).length)} di KlinikMu.</p>}
        {t.stage.still_days > STILL_DAYS && <p className={s.warnNotice}>Tidak ada perubahan sejak {wibDay(t.stage.changed_at)}. Hubungi klinik dan catat hasilnya di Catatan.</p>}
        {may.onboarding && <div className={s.actions}><Link prefetch={false} className={s.primary} href={`/vendor/onboarding/${t.id}`}>Buka Penyiapan</Link></div>}
      </Card>
    );
  }
  if (t.state === "live" || t.state === "suspended") {
    const h = HEALTH[t.health];
    const idle = t.state === "live" && t.used_days_7 === 0;
    return (
      <Card title={t.health !== "ok" || idle ? "Yang Perlu Dilihat" : "Kondisi Klinik"} badge={<StatusBadge tone={h.tone}>{h.word}</StatusBadge>}>
        {request}
        {t.state === "suspended" && <p className={s.boxText}><strong>Klinik ditangguhkan.</strong> Booking baru dan situs klinik berhenti. Rekam medis dan kasir untuk janji yang ada tetap terbuka.</p>}
        {t.health_reasons.length > 0 ? (
          <ul className="m-0 grid list-none gap-3 p-0" aria-label="Sebabnya">
            {t.health_reasons.map((r) => (
              <li key={r.code} className="grid gap-0.5">
                <span className={s.boxText}>{r.tone === "info" ? reasonWords(r) : <strong>{reasonWords(r)}</strong>}</span>
                <span className={s.boxMuted}>{reasonHelp(r.code)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.boxText}>Tidak ada antrean atau kegagalan yang perlu dilihat.</p>
        )}
        <p className={idle ? s.boxText : s.boxMuted}>{idle ? <><strong>Tidak dipakai 7 hari ini.</strong> Tanyakan ke klinik apakah ada kendala.</> : `${usedWords(t.used_days_7)}.`}</p>
        {t.health !== "ok" && (may.health || may.integrations) && (
          <div className={s.actions}>
            {may.health && <Link prefetch={false} className={s.primary} href="/vendor/kesehatan">Buka Kesehatan Sistem</Link>}
            {may.integrations && <Link prefetch={false} className={s.plain} href={`/vendor/integrasi?tenant=${t.id}`}>Buka Integrasi</Link>}
          </div>
        )}
      </Card>
    );
  }
  if (t.state === "closed") {
    return (
      <Card title="Klinik Sudah Ditutup">
        <p className={s.boxText}>Akses klinik berakhir{t.exit?.closed_at ? ` pada ${wibDay(t.exit.closed_at)}` : ""}. Tidak ada data yang dihapus.</p>
        <p className={s.boxMuted}>Rekam medis disimpan paling sedikit 25 tahun sejak kunjungan terakhir pasien (Permenkes 24 Tahun 2022, Pasal 39).</p>
      </Card>
    );
  }
  return request ? <Card title="Langkah Berikutnya">{request}</Card> : null;
}
