// The first card of a clinic's record: what stands still, why, and the one thing to do about it (VENDOR-PLAN 3). Pure: the page gives the
// answer of vendor_console_tenant_detail. A clinic that is not open yet has its step here too; the invitation itself is TenantActions.
import Link from "next/link";
import { FormSection } from "../../../../components/templates/form-page";
import { buttonVariants } from "../../../../components/ui/button";
import { Notice } from "../../../../components/ui/notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { HEALTH, isOurs, orderedBlockers, reasonHelp, reasonWords, stageView, STILL_DAYS } from "../../../../modules/vendor/tenants/health";
import type { TenantDetail } from "../../../../modules/vendor/tenants/tenants";
import { openedThisWeek, wibDay } from "../tenant-list";
import { ACTIONS, MUTED, TEXT } from "../parts";

const N = new Intl.NumberFormat("id-ID");

export function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  return (
    <div className="grid gap-1">
      <p className={TEXT}>{done} dari {total} selesai</p>
      <progress className="h-2 w-full overflow-hidden rounded-full [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary" value={done} max={total} aria-label={label} />
    </div>
  );
}

function Card({ title, badge, children }: { title: string; badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <FormSection id="langkah" title={title} action={badge} stacked>{children}</FormSection>
  );
}

export function NextStep({ t, waiting, may }: { t: TenantDetail; waiting: string | null; may: { onboarding: boolean; health: boolean } }) {
  // An open request of two people comes first: nothing else moves the clinic's status meanwhile.
  const request = waiting && <Notice tone="warning">{waiting} <a className="font-semibold underline underline-offset-2" href="#siklus">Lihat pengajuannya</a></Notice>;
  if (t.stage && t.state === "onboarding") {
    const v = stageView(t.stage);
    const open = orderedBlockers(t.stage.blockers);
    return (
      <Card title="Langkah berikutnya" badge={<StatusBadge tone={v.tone}>{v.word}</StatusBadge>}>
        {request}
        {v.total !== null && v.done !== null && <Progress done={v.done} total={v.total} label="Kemajuan penyiapan" />}
        <p className={TEXT}><strong>Menunggu {v.turn}:</strong> {v.next}</p>
        {open.length > 1 && <p className={MUTED}>Masih terbuka: {N.format(open.filter((b) => !isOurs(b)).length)} di klinik, {N.format(open.filter(isOurs).length)} di KlinikMu.</p>}
        {t.stage.still_days > STILL_DAYS && <Notice tone="warning">Tidak ada perubahan sejak {wibDay(t.stage.changed_at)}. Hubungi klinik dan catat hasilnya di Catatan.</Notice>}
        {may.onboarding && <div className={ACTIONS}><Link prefetch={false} className={`${buttonVariants()} no-underline`} href={`/vendor/onboarding/${t.id}`}>Buka Penyiapan</Link></div>}
      </Card>
    );
  }
  if (t.state === "live" || t.state === "suspended") {
    const h = HEALTH[t.health];
    const idle = t.state === "live" && t.used_days_7 === 0 && !openedThisWeek(t.go_live_at ?? t.created_at);
    return (
      <Card title={t.health !== "ok" || idle ? "Yang perlu dilihat" : "Kondisi klinik"} badge={<StatusBadge tone={h.tone}>{h.word}</StatusBadge>}>
        {request}
        {t.state === "suspended" && <p className={TEXT}><strong>Klinik ditangguhkan.</strong> Booking baru dan situs klinik berhenti. Rekam medis dan kasir untuk janji yang ada tetap terbuka.</p>}
        {t.health_reasons.length > 0 ? (
          <ul className="m-0 grid list-none gap-3 p-0" aria-label="Sebabnya">
            {t.health_reasons.map((r) => (
              <li key={r.code} className="grid gap-0.5">
                <span className={TEXT}>{r.tone === "info" ? reasonWords(r) : <strong>{reasonWords(r)}</strong>}</span>
                <span className={MUTED}>{r.tone !== "info" && !may.health ? "Diperiksa tim Dukungan." : reasonHelp(r.code)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={TEXT}>Tidak ada antrean atau kegagalan yang perlu dilihat.</p>
        )}
        {idle && <p className={TEXT}><strong>Tidak dipakai 7 hari ini.</strong> Tanyakan ke klinik apakah ada kendala.</p>}
        {t.health !== "ok" && may.health && (
          <div className={ACTIONS}>
            <Link prefetch={false} className={`${buttonVariants()} no-underline`} href="/vendor/kesehatan">Buka Kesehatan Sistem</Link>
          </div>
        )}
      </Card>
    );
  }
  if (t.state === "closed") {
    return (
      <Card title="Klinik sudah ditutup">
        <p className={TEXT}>Akses klinik berakhir{t.exit?.closed_at ? ` pada ${wibDay(t.exit.closed_at)}` : ""}. Tidak ada data yang dihapus.</p>
        <p className={MUTED}>Rekam medis disimpan paling sedikit 25 tahun sejak kunjungan terakhir pasien (Permenkes 24 Tahun 2022, Pasal 39).</p>
      </Card>
    );
  }
  return request ? <Card title="Langkah berikutnya">{request}</Card> : null;
}
