// Janji (PLAN rank 17; UX-5, PR-6, PR-22, PR-83, BILL-13): one appointment with its state, the DP and the changes: Konfirmasi, Ubah
// Jadwal, Batalkan and Tidak Datang. What a change does to the DP is shown before it is made. The nine calendar roles read it at their
// branches; the five writers change it. Another branch's or another clinic's id is not found. ?aksi=ubah|batal opens one change.
import { cn } from "cn";
import { Banknote, CalendarClock, CalendarPlus, CalendarX, Clock, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FormColumns, FormRow, FormSection } from "../../../../components/templates/form-page";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { LoadingList, SuccessNotice } from "../../../../components/ui/states";
import { PROFILE_READERS } from "../../../../modules/patients/profile";
import { PAYERS, READERS as KASIR_READERS } from "../../kasir/labels";
import { loadJanji } from "../janji";
import { CancelForm, ConfirmForm, MoveForm, NoShowForm, PermitWarning } from "../janji-forms";
import { affectedHref, depositBefore, depositNow, DONE, moment, movedDeposit, movePrice, noShowAsk, NOT_MOVABLE, parseAffectedFrom, resultNow, visitedText } from "../janji-text";
import { ContactLinks, tint } from "../janji-view";
import { HoldPanel } from "../hold";
import { ReplacePanel } from "../replace-panel";
import { AfterControl } from "../kontrol/after-booking";
import { VisitedForm } from "../visited";
import { CHANNEL, localDate, noShowQuestion, rupiah, STATE, time, ZONE } from "../labels";

export const metadata: Metadata = { title: "Janji" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ aksi?: string; hasil?: string; asal?: string }> };
const outline = cn(buttonVariants({ variant: "outline" }), "no-underline");
const destructive = cn(buttonVariants({ variant: "destructive" }), "no-underline");

async function Body({ params, searchParams }: Props) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const p = await loadJanji(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title="Janji" state={{ kind: "permission", object: "jadwal", page: "/jadwal", role: p.role }} />;
  if (p.kind !== "ok") notFound();
  const { a } = p;
  const tz = a.branch.timezone;
  const zone = ZONE[tz] ?? "";
  const st = STATE[a.state] ?? { label: a.state, tone: "neutral" as const };
  const lapsed = a.state === "held" && a.holdUntil !== null && a.holdUntil.getTime() <= a.now.getTime();
  const change = p.write && (a.state === "booked" || a.state === "confirmed");
  // Treated on another visit that day (0262): no ordinary change, the booking is closed as came and not served.
  const visited = change && a.deposit?.state === "held" ? a.deposit.visited : null;
  const act = change && ((q.aksi === "ubah" && !visited) || (q.aksi === "batal" && (!visited || p.clinic))) ? q.aksi : "";
  const self = `/jadwal/${a.id}`;
  // Opened from Janji Terdampak: someone or something of the clinic is not there, so the change starts from that and goes back to that list.
  const asal = p.write ? parseAffectedFrom(q.asal) : null;
  const shown = resultNow(a.deposit);
  const heldAmount = a.deposit?.state === "held" && a.deposit.amount !== null ? { amount: a.deposit.amount } : null;
  const ready = a.now.getTime() >= a.noShowFrom.getTime();
  const pay = PAYERS.has(p.role) && a.state === "held" && !lapsed && !a.deposit;
  // Late today (P08): the same booking at a later time comes before any change, because a change may cost the DP.
  const late = change && !visited && p.day === p.today; // also before the start: she calls to say she comes later (DEPOSIT-06)
  const lateLink = <Link href={`${self}/terlambat`} className={outline}><Clock aria-hidden="true" />Datang Terlambat Hari Ini</Link>;
  const oldDp = movedDeposit(a.movedFrom?.deposit ?? null);
  const facts: [string, React.ReactNode][] = [
    ["No. RM", a.patientMrn],
    ["Layanan", a.serviceName],
    ["Tenaga", a.performerName],
    ...(a.rooms.length ? [["Ruang", a.rooms.map((x) => x.name).join(", ")] as [string, string]] : []),
    ...(a.devices.length ? [["Alat", a.devices.map((x) => x.name).join(", ")] as [string, string]] : []),
    ...(p.desk?.expectedAt ? [["Ditunggu", `${time(p.desk.expectedAt, tz)} ${zone}, datang terlambat`] as [string, string]] : []),
    ["Cabang", a.branch.name],
    ["Dibuat lewat", CHANNEL[a.channel] ?? (a.channel === "online" ? "Booking online" : a.channel)],
    ...(a.note ? [["Catatan", a.note] as [string, string]] : []),
    ...(a.reason ? [["Alasan", a.reason] as [string, string]] : []),
  ];
  const main = act === "ubah" && !a.movable ? (
    <FormSection id="ubah" title="Ubah Jadwal" stacked>
      <p role="status" data-slot="not-movable" className="m-0 text-sm font-medium">{NOT_MOVABLE}</p>
      <p className="m-0 text-sm">{depositBefore(a.deposit, tz, "batal", a.now)}{shown === "forfeited" && (p.clinic ? " Bila bukan pasien yang meminta, pilih Kendala klinik agar DP pasien tidak hangus." : " Bila bukan pasien yang meminta, minta manajer cabang membatalkan dengan alasan Kendala klinik agar DP pasien tidak hangus.")}</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        <Link href={self} className={outline}>Kembali</Link>
        <Link href={`/jadwal/baru?${new URLSearchParams({ cabang: a.branch.id, pasien: a.patientId })}`} className={outline}><CalendarPlus aria-hidden="true" />Buat Janji Baru</Link>
        <Link href={`${self}?aksi=batal`} className={destructive}><CalendarX aria-hidden="true" />Batalkan</Link>
      </div>
    </FormSection>
  ) : act === "ubah" ? (
    <MoveForm ctx={p.ctx} id={a.id} branch={a.branch.id} tz={tz} versionId={a.moveVersionId} price={{ patient: movePrice(a.priceNow, a.priceKept, false), clinic: movePrice(a.priceNow, a.priceKept, true) }} performerId={a.unstaffed ? "" : a.performerId} performers={p.performers} date={p.day} today={p.today}
      shown={shown} depositText={`${depositBefore(a.deposit, tz, "ubah", a.now)}${shown === "none" ? "" : " DP tidak ikut ke jadwal baru."}`} back={asal ? affectedHref(a.branch.id, asal.cause, asal.from, asal.to) : self} asal={asal ? q.asal : undefined}
      away={asal ? (asal.cause.kind === "staff" ? `${a.performerName} berhalangan` : asal.cause.kind === "room" ? "Ruang tidak bisa dipakai" : "Alat tidak bisa dipakai") : a.unstaffed ? `${a.performerName} tidak lagi bertugas pada jadwal ini` : undefined}
      byClinic={p.clinic ? { shown: p.byClinic, text: p.byClinic === "none" ? "Tidak ada DP yang ditahan untuk janji ini." : p.byClinic === "waiting"
        ? `${heldAmount ? `DP ${rupiah(heldAmount.amount)}` : "DP"} ditahan dan tidak hangus. Pasien memilih saldo atau uang kembali. Jadwal baru tidak perlu DP.` : "DP masuk saldo pasien dan tidak hangus. Jadwal baru tidak perlu DP." } : null}
      clinicNote={shown === "forfeited" ? (p.clinic ? "Bila klinik yang berhalangan, pilih Kendala klinik agar DP pasien tidak hangus."
        : "Bila klinik yang berhalangan, minta manajer cabang yang mengubah jadwalnya agar DP pasien tidak hangus.") : null} />
  ) : act === "batal" ? (
    <CancelForm ctx={p.ctx} id={a.id} clinic={p.clinic} shown={shown} clinicShown={p.byClinic} visited={visited !== null} depositText={depositBefore(a.deposit, tz, "batal", a.now)} back={self}
      held={a.deposit?.state === "held" && a.deposit.id && p.dpPaidBy ? { id: a.deposit.id, paidBy: p.dpPaidBy } : null} amountText={heldAmount ? `DP ${rupiah(heldAmount.amount)}` : "DP"} />
  ) : visited ? (
    <FormSection id="tindakan" title="Pasien sudah datang" stacked>
      <p role="status" className="m-0 text-sm">{visitedText(visited === "here" ? "visited_here" : "visited_elsewhere")}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {(visited === "here" || p.clinic) && (a.now.getTime() >= a.startsAt.getTime() ? <VisitedForm ctx={p.ctx} id={a.id} lead={p.clinic} forfeits={p.dpForfeits} /> : <p className="m-0 text-sm text-muted-foreground">{`Janji bisa ditutup mulai ${time(a.startsAt, tz)} ${zone}.`}</p>)}
        {p.clinic && <Link href={`${self}?aksi=batal`} className={outline}><CalendarX aria-hidden="true" />Batalkan karena Klinik</Link>}
      </div>
    </FormSection>
  ) : change ? (
    <FormSection id="tindakan" title="Tindakan">
      {a.state === "booked" && <FormRow label="Konfirmasi" help="Pasien sudah memastikan akan datang."><ConfirmForm ctx={p.ctx} id={a.id} /></FormRow>}
      {late && <FormRow label="Pasien terlambat" help="Janji dan DP tetap, hanya jam datangnya yang berubah.">{lateLink}</FormRow>}
      <FormRow label="Pindah waktu" help="Pilih tanggal, jam, atau tenaga yang lain."><Link href={`${self}?aksi=ubah`} className={outline}><CalendarClock aria-hidden="true" />Ubah Jadwal</Link></FormRow>
      <FormRow label="Pasien tidak datang" help={ready ? "Aplikasi bertanya dulu sebelum menandai." : undefined}>
        {ready ? <NoShowForm ctx={p.ctx} id={a.id} ask={noShowAsk(a.patientName, a.deposit) ?? noShowQuestion(a.patientName, heldAmount, a.deposit?.state === "held")} />
          : <p className="m-0 text-sm text-muted-foreground">{`Tidak Datang bisa ditandai mulai ${localDate(a.noShowFrom, tz) === p.today ? `${time(a.noShowFrom, tz)} ${zone}` : moment(a.noShowFrom, tz)}.`}</p>}
      </FormRow>
      <FormRow label="Batal" help="Yang terjadi pada DP ditampilkan dulu."><Link href={`${self}?aksi=batal`} className={destructive}><CalendarX aria-hidden="true" />Batalkan</Link></FormRow>
    </FormSection>
  ) : null;
  const dp = (
    <FormSection title="DP" stacked>
      <p data-slot="deposit-now" className="m-0 text-sm [overflow-wrap:anywhere]">
        {a.deposit ? depositNow(a.deposit, tz, a.now, change) : a.state === "held" && a.holdUntil && !lapsed ? `Menunggu DP sampai ${moment(a.holdUntil, tz)}.` : lapsed ? "DP tidak diterima sampai batas waktunya. Slot sudah dilepas." : "Tidak ada DP."}
      </p>
      {p.desk && <HoldPanel ctx={p.ctx} role={p.role} a={a} desk={p.desk} lapsed={lapsed} today={p.today} />}
      {shown === "waiting" && !change && KASIR_READERS.has(p.role) && <div><Link href="/kasir/dp" className={outline}>Buka DP Perlu Diputuskan</Link></div>}
      {pay && <div><Link href={`/kasir/paket-saldo/${a.patientId}#dp`} className={cn(buttonVariants(), "no-underline")}><Banknote aria-hidden="true" />Terima DP di Kasir</Link></div>}
    </FormSection>
  );
  const contact = (
    <FormSection title="Hubungi pasien" stacked>
      <div className="flex min-w-0 flex-wrap gap-2"><ContactLinks contact={p.contact} patientId={a.patientId} name={a.patientName} /></div>
    </FormSection>
  );
  return (
    <>
      <PageTitle avatar back={asal ? { href: affectedHref(a.branch.id, asal.cause, asal.from, asal.to), label: "Janji Terdampak" } : { href: `/jadwal?${new URLSearchParams({ cabang: a.branch.id, tampilan: "hari", tanggal: p.day })}`, label: "Jadwal" }} title={a.patientName}
        status={lapsed ? { tone: "neutral", label: "Batas DP lewat" } : st} subtitle={`${moment(a.startsAt, tz).replace(` ${zone}`, "")}–${time(a.endsAt, tz)} ${zone}`} facts={facts}
        secondary={(PROFILE_READERS as readonly string[]).includes(p.role) ? [{ label: "Profil Pasien", href: `/pasien/${a.patientId}`, icon: <UserRound /> }] : []} />
      {q.hasil && Object.hasOwn(DONE, q.hasil) && <SuccessNotice message={DONE[q.hasil]} />}
      {(q.hasil === "tutup-saldo" || q.hasil === "tidak-datang") && p.write && <div><Link href={`/jadwal/baru?${new URLSearchParams({ cabang: a.branch.id, pasien: a.patientId })}`} className={outline}><CalendarPlus aria-hidden="true" />Buat Janji Baru</Link></div>}
      <AfterControl done={q.hasil} role={p.role} patient={a.patientId} />
      {a.movedFrom && (
        <p className="m-0 text-sm">{`Dipindah dari ${moment(a.movedFrom.startsAt, tz)}. ${oldDp ?? ""} `}<Link href={`/jadwal/${a.movedFrom.id}`} className={tint}>Buka Janji Lama</Link></p>
      )}
      {a.movedTo && <p className="m-0 text-sm">Janji ini sudah dipindah. <Link href={`/jadwal/${a.movedTo}`} className={tint}>Buka Janji Baru</Link></p>}
      {a.unstaffed && <ReplacePanel ctx={p.ctx} id={a.id} patient={a.patientName} performer={a.performerName} options={p.replacements} held={a.state === "held"} />}
      {(a.permitExpired || p.permitInvalid) && <PermitWarning name={a.performerName} date={p.day} invalid={!a.permitExpired} />}
      {late && act === "ubah" && <div role="note" className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 p-3 text-sm"><span className="min-w-0">Pasien masih bisa datang hari ini? Janji dan DP-nya tetap.</span>{lateLink}</div>}
      {main ? <FormColumns record={act !== "ubah" && act !== "batal"} side={p.write && <>{dp}{contact}</>}>{main}</FormColumns> : p.write && <FormColumns side={contact}>{dp}</FormColumns>}
    </>
  );
}

export default function JanjiPage(props: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Announcer>
        <Announcement />
        <Suspense fallback={<><PageTitle title="Janji" /><LoadingList rows={4} label="Memuat janji" /></>}><Body {...props} /></Suspense>
      </Announcer>
    </main>
  );
}
