// Datang Terlambat (P08; rulebook DEPOSIT-06): a patient who is late today, or calls before the start to say so, keeps the booking and the DP.
// The free times of today are offered first; when none is left the booking ends and the DP goes to the balance. Its own page: the free times are
// read under the lock of the branch's bookings.
import type { Metadata } from "next";
import { cn } from "cn";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { FormColumns, FormRow, FormSection } from "../../../../../components/templates/form-page";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { LoadingList } from "../../../../../components/ui/states";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { lateOptions } from "../../../../../modules/cashier/deposits/holds";
import { renderedContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { appointmentDetail } from "../../../../../modules/scheduling/appointments/appointments";
import { UUID } from "../../../pelimpahan/run";
import { WRITERS } from "../../data";
import { ArriveLateForm, NoRoomForm, ReleaseForm } from "../../hold-forms";
import { moment } from "../../janji-text";
import { rupiah, time, ZONE } from "../../labels";

export const metadata: Metadata = { title: "Datang Terlambat" };
const outline = cn(buttonVariants({ variant: "outline" }), "no-underline");
const line = "m-0 text-sm";

async function load(id: string) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const role = rc.kind === "blocked" ? undefined : rc.active.context.actingRole;
  if (rc.kind === "blocked" || !WRITERS.includes(role ?? "")) return { kind: "forbidden" as const, role };
  if (!UUID.test(id)) return { kind: "not-found" as const };
  const c = rc.active.context;
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const a = await appointmentDetail(db, id);
      const open = a.state === "booked" || a.state === "confirmed";
      return { kind: "ok" as const, ctx: renderedContext(c), a, o: open ? await lateOptions(db, id) : null };
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" as const };
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" as const, role };
    throw e;
  }
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = await load(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title="Datang Terlambat" state={{ kind: "permission", object: "jadwal", roles: WRITERS as Role[], role: p.role }} />;
  if (p.kind !== "ok") notFound();
  const { a, o, ctx } = p;
  const tz = a.branch.timezone, zone = ZONE[tz] ?? "", back = `/jadwal/${a.id}`;
  const title = <PageTitle avatar back={{ href: back, label: "Janji" }} title={a.patientName} subtitle={`${a.serviceName} · ${moment(a.startsAt, tz)}`} />;
  if (!o || !o.today) {
    return (
      <>{title}
        <FormSection title="Datang Terlambat" stacked>
          <p role="status" className={line}>{!o ? "Janji ini sudah tidak terjadwal." : "Janji ini bukan untuk hari ini. Pakai Ubah Jadwal, atau tandai tidak datang."}</p>
          <div><Link href={o ? `${back}?aksi=ubah` : back} className={outline}>{o ? "Ubah Jadwal" : "Buka Janji"}</Link></div>
        </FormSection>
      </>
    );
  }
  const sum = o.deposit === null ? "DP" : `DP ${rupiah(o.deposit)}`; // Central CS reads that a DP is held, not how much
  const dp = o.held ? ` ${sum} tetap ditahan.` : "";
  const others = (
    <FormSection title="Pilihan lain">
      <FormRow label="Lepas slot" help="Ruang dan jam petugas bisa dipakai pasien lain. Janji dan DP tetap.">
        {!o.reserved ? <p className={line}>Slot janji ini sudah dilepas.</p> : a.now.getTime() >= o.releaseFrom.getTime() ? <ReleaseForm ctx={ctx} id={a.id} /> : <p className={line}>{`Bisa dilepas mulai ${time(o.releaseFrom, tz)} ${zone}.`}</p>}
      </FormRow>
      <FormRow label="Pindah hari" help="Aturan DP untuk perubahan jadwal ditampilkan dulu."><Link href={`${back}?aksi=ubah`} className={outline}>Ubah Jadwal</Link></FormRow>
    </FormSection>
  );
  return (
    <>{title}
      <FormColumns record side={others}>
        <FormSection title="Datang terlambat hari ini" description={`Janji yang sama, jam yang lain, dengan ${a.performerName}.${dp}`} stacked>
          {o.expectedAt && <p role="status" className={line}>{`Pasien ditunggu jam ${time(o.expectedAt, tz)} ${zone}.`}</p>}
          {o.times.length > 0 ? <ArriveLateForm ctx={ctx} id={a.id} times={o.times.map((t) => ({ value: t.toISOString(), label: `${time(t, tz)} ${zone}` }))} /> : (
            <>
              <p role="status" className={line}>{`Tidak ada jam kosong lagi hari ini dengan ${a.performerName}.`}</p>
              {a.deposit?.resultNow === "waiting"
                ? <><p className={line}>Klinik yang mengganti petugas, atau petugas, ruang, atau alatnya tidak tersedia, jadi DP tidak hangus. Pilih jam lain, atau batalkan janjinya. Setelah itu pasien memilih saldo atau uang kembali.</p>
                  <div className="flex min-w-0 flex-wrap gap-2"><Link href={`${back}?aksi=ubah`} className={outline}>Ubah Jadwal</Link><Link href={`${back}?aksi=batal`} className={outline}>Batalkan</Link></div></>
                : o.held
                ? <><p className={line}>{`Janji bisa ditutup sekarang. ${sum} masuk saldo pasien, tidak hangus.`}</p><NoRoomForm ctx={ctx} id={a.id} /></>
                : <p className={line}>Tawarkan hari lain lewat Ubah Jadwal.</p>}
            </>
          )}
        </FormSection>
      </FormColumns>
    </>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat jam kosong" record />}><Body params={params} /></Suspense>
    </main>
  );
}
