// The figures of the nurse and the therapist on top of Ruang Tindakan, which is also where both start (AU-clinical-17; before, a page of its own with the same
// patients a second time): who can come in next, the next booking of the branch (she has not arrived), and the own commission of this month (K17: gross and
// adjustments, target_mine). Each is read apart: one that fails says "Belum tersedia" and never zero, and the list below still stands.
import "server-only";
import { KpiCard, KpiGrid } from "../../../components/dashboard/kpi-card";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { logFailure } from "../../../lib/log";
import { myTarget } from "../../../modules/commission/targets/targets";
import { getBranch } from "../../../modules/org/branches/branches";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { calendar } from "../../../modules/scheduling/appointments/appointments";
import type { RoomVisit, Waits } from "../../../modules/treatment/treatment";
import { clockAt } from "../branch-time";
import { bookedWith, canTake, nextPatient, toStart } from "./order";

export type Booking = { at: string; patientName: string; serviceName: string; href: string };
/** undefined: it could not be read; null for `booking`: nobody is booked later today. */
export type OwnFigures = { booking?: Booking | null; commission?: { month: string; amount: number; href: string } };

async function optional<T>(reader: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    if (!(e instanceof CommandError)) logFailure("ruang: reader failed", e, { reader });
    return undefined;
  }
}

/** Null for a doctor, who starts at Antrean Dokter, and without a branch. */
export async function loadOwn(): Promise<OwnFigures | null> {
  const rc = await requestContext();
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c?.activeBranchId || !["nurse", "therapist"].includes(c.actingRole)) return null;
  const branch = c.activeBranchId;
  const pool = await appPool();
  // The day and the moment of the branch, on the clock of the database.
  const base = await optional("own-day", () => withTenantContext(pool, c, async (db) => {
    const b = await getBranch(db, branch);
    if (!b) return null;
    const r = (await db.query<{ d: string; ms: string }>(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d, extract(epoch from clock_timestamp()) * 1000 as ms`, [b.timezone])).rows[0];
    return { today: r.d, now: Number(r.ms) };
  }));
  if (!base) return {};
  const [booking, commission] = await Promise.all([
    optional("own-booking", () => withTenantContext(pool, c, async (db) => {
      const next = (await calendar(db, branch, base.today, base.today)).appointments
        .filter((a) => (a.state === "booked" || a.state === "confirmed") && a.startsAt.getTime() >= base.now)
        .sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime() || x.id.localeCompare(y.id))[0];
      return next ? { at: next.startsAt.toISOString(), patientName: next.patientName, serviceName: next.serviceName, href: `/jadwal?cabang=${branch}&tampilan=hari&tanggal=${base.today}` } : null;
    })),
    // The month is said: SET-25 may make a quarter the usual target period.
    optional("own-commission", () => withTenantContext(pool, c, async (db) => {
      const t = await myTarget(db, base.today.slice(0, 7));
      const month = /^\d{4}-\d{2}$/.test(t.period) ? t.period : base.today.slice(0, 7);
      return { month, amount: t.scorecard.commission_net, href: `/saya/komisi?bulan=${month}` };
    })),
  ]);
  return { booking, commission };
}

const rupiah = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "").replace(/^-/, "\u2212");
const monthName = (m: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const LATER = "Belum bisa dibaca. Muat ulang halaman.";

export function OwnFiguresRow({ own, visits, waits, additions, tz }: { own: OwnFigures; visits: RoomVisit[]; waits: Waits | null; additions?: ReadonlySet<string> | null; tz: string }) {
  const n = nextPatient(visits, waits, additions);
  const { booking: b, commission: c } = own;
  const names = n && [...new Set((n.last_finished_at ? toStart(n, additions) : n.items).map((i) => i.name))].join(", ");
  const left = visits.filter((v) => canTake(v, waits, additions));
  const nobody = left.length === 0 ? "Tidak ada pasien yang menunggu tindakan." : left.every((v) => v.holder && !v.holder.me) ? "Semua pasien sudah ada petugasnya." : "Pasien yang menunggu perlu petugas lain.";
  // Integer rupiah only (11): anything else is no evidence.
  const money = c && Number.isSafeInteger(c.amount) ? c : undefined;
  return (
    <div className="@container min-w-0">
      <KpiGrid label="Hari ini" cols={3}>
        <KpiCard id="berikutnya" label="Pasien berikutnya" href={n ? `/ruang/${n.visit_id}` : undefined} value={n ? n.patient_name : "Tidak ada"}
          note={n ? [`Datang ${clockAt(n.checked_in_at, tz)}`, n.last_finished_at ? `Lanjutan: ${names}` : names, !n.holder && !n.mine && n.booked && bookedWith(n.booked)].filter(Boolean).join(" · ") : nobody} />
        <KpiCard id="janji" label="Janji berikutnya" href={b?.href} value={b === undefined ? undefined : b ? clockAt(b.at, tz) : "Tidak ada"} unavailable={LATER}
          note={b ? `${b.patientName} · ${b.serviceName}. Belum datang.` : "Tidak ada janji lagi hari ini."} />
        <KpiCard id="komisi" label="Komisi saya bulan ini" href={money?.href} value={money && rupiah(money.amount)} unavailable={LATER}
          note={money && `${monthName(money.month)}. Perkiraan setelah penyesuaian; dibayar setelah batch disetujui.`} />
      </KpiGrid>
    </div>
  );
}
