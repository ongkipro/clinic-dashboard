// Janji (PLAN rank 17; UX-5, PR-6, PR-22, PR-83, BILL-13): one appointment with its state, the DP and the changes: Konfirmasi, Ubah
// Jadwal, Batalkan and Tidak Datang. What a change does to the DP is shown before it is made. The nine calendar roles read it at their
// branches; the five writers change it. Another branch's or another clinic's id is not found. ?aksi=ubah|batal opens one change.
import { cn } from "cn";
import { Banknote, CalendarClock, CalendarDays, CalendarPlus, CalendarX, Clock, Link2, UserPlus, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FormColumns, FormRow, FormSection } from "../../../../components/templates/form-page";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { whole } from "../../../../components/templates/whole";
import { buttonVariants } from "../../../../components/ui/button";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { LoadingList, SuccessNotice } from "../../../../components/ui/states";
import { PROFILE_READERS } from "../../../../modules/patients/profile";
import { PAYERS, READERS as KASIR_READERS } from "../../kasir/labels";
import { type JanjiData, loadJanji, offeredHere } from "../janji";
import { CancelForm, ConfirmForm, MoveForm, NoShowForm, PermitWarning } from "../janji-forms";
import { affectedHref, depositBefore, depositNow, DONE, moment, movedDeposit, movePrice, noShowAsk, NOT_MOVABLE, parseAffectedFrom, resultNow, visitedText } from "../janji-text";
import { ContactLinks, tint } from "../janji-view";
import { HoldPanel } from "../hold";
import { shortNotice } from "../../../../modules/catalog/service/before-care";
import { BeforeCard } from "./before";
import { CancelWhole, type Member, MoveWhole, WholeOrOne } from "../bersama/whole";
import { AddFriend, MoveFriends } from "../bersama/friends";
import { MoveCourse } from "../rangkaian/rows";
import { courseText } from "../rangkaian/words";
import { CopyText } from "../../../../components/ui/copy-text";
import { ReadyText } from "../../../../components/ui/ready-text";
import { bookedText, heldText } from "../../../../lib/quick-reply";
import { MOST_FRIENDS } from "../../../../modules/scheduling/friends/friends";
import { daysBetween } from "../../../../modules/scheduling/course/pick";
import { ReplacePanel } from "../replace-panel";
import { AfterControl } from "../kontrol/after-booking";
import { AskedHere } from "../permintaan-pasien/asked";
import { SEARCHERS } from "../data";
import { PAGE_MAKERS } from "../../pasien/[id]/tabs";
import { VisitedForm } from "../visited";
import { JoinVisit } from "../../hari-ini/join";
import { BOARD } from "../../hari-ini/data";
import { CHANNEL, dateLabel, localDate, noShowQuestion, rupiah, STATE, time, ZONE } from "../labels";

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
  const friendsNow = p.mates.filter((m) => m.kind === "friends");
  // Ajak Teman: the roles that find or register a patient at the desk; the hour must still come
  const invite = change && !visited && SEARCHERS.includes(p.role) && a.startsAt.getTime() > a.now.getTime() && friendsNow.length + 1 < MOST_FRIENDS;
  const act = invite && q.aksi === "teman" ? "teman" : change && ((q.aksi === "ubah" && !visited) || (q.aksi === "batal" && (!visited || p.clinic))) ? q.aksi : "";
  const self = `/jadwal/${a.id}`;
  // Opened from Janji Terdampak: someone or something of the clinic is not there, so the change starts from that and goes back to that list.
  const asal = p.write ? parseAffectedFrom(q.asal) : null;
  const shown = resultNow(a.deposit);
  const heldAmount = a.deposit?.state === "held" && a.deposit.amount !== null ? { amount: a.deposit.amount } : null;
  const ready = a.now.getTime() >= a.noShowFrom.getTime();
  const pay = PAYERS.has(p.role) && a.state === "held" && !lapsed && !a.deposit;
  // Late today (P08): the same booking at a later time comes before any change, because a change may cost the DP.
  const late = change && !visited && p.day === p.today; // also before the start: she calls to say she comes later (DEPOSIT-06)
  // The patient of this appointment is here, or was treated here today (0368): it joins that visit instead of being marked as not come.
  const here = change ? p.same?.joinable[0] : undefined;
  const joined = p.same?.joined[0];
  const join = here && (
    <FormRow label="Pasien sudah datang" help={`Datang ${time(here.checkedInAt, tz)} ${zone}${here.open ? ", kunjungannya masih berjalan" : ", kunjungannya sudah ditutup"}.`}>
      {BOARD.includes(p.role) ? <JoinVisit ctx={p.ctx} visit={here.visitId} appointment={a.id} name={a.patientName} what={`${a.serviceName} ${time(a.startsAt, tz)}`} came={`${time(here.checkedInAt, tz)} ${zone}`} open={here.open} deposit={here.deposit} />
        : <p className="m-0 text-sm text-muted-foreground">Minta front office cabang menggabungkan janji ini ke kunjungan itu.</p>}
    </FormRow>
  );
  const lateLink = <Link href={`${self}/terlambat`} className={outline}><Clock aria-hidden="true" />Datang Terlambat Hari Ini</Link>;
  const oldDp = movedDeposit(a.movedFrom?.deposit ?? null);
  const facts: [string, React.ReactNode][] = [
    ["No. RM", a.patientMrn],
    ["Layanan", a.serviceName],
    ["Petugas", a.performerName],
    ...(a.rooms.length ? [["Ruang", a.rooms.map((x) => x.name).join(", ")] as [string, string]] : []),
    ...(a.devices.length ? [["Alat", a.devices.map((x) => x.name).join(", ")] as [string, string]] : []),
    ...(p.desk?.expectedAt ? [["Ditunggu", `${time(p.desk.expectedAt, tz)} ${zone}, datang terlambat`] as [string, string]] : []),
    ["Cabang", a.branch.name],
    ["Dibuat lewat", CHANNEL[a.channel] ?? (a.channel === "online" ? "Booking online" : a.channel)],
    ...(a.note ? [["Catatan", a.note] as [string, string]] : []),
    ...(a.reason ? [["Alasan", a.reason] as [string, string]] : []),
  ];
  // Several services in one visit (FF-3): a change asks "semua" or "hanya ini".
  const visitMates = p.mates.filter((m) => m.kind === "visit");
  type Tied = NonNullable<Extract<JanjiData, { kind: "ok" }>["whole"]>;
  const toMembers = (list: Tied | null, say: (x: Tied[number]["a"]) => { service: string; when: string }): Member[] | null => (!asal && list ? list.map(({ a: x, byClinic }) => ({
    id: x.id, ...say(x), versionId: x.moveVersionId, performerId: x.performerId,
    move: { shown: resultNow(x.deposit), text: `${depositBefore(x.deposit, tz, "ubah", a.now)}${resultNow(x.deposit) === "none" ? "" : " DP tidak ikut ke jadwal baru."}` },
    cancel: { shown: resultNow(x.deposit), text: depositBefore(x.deposit, tz, "batal", a.now) },
    clinic: { shown: byClinic, text: byClinic === "none" ? "Tidak ada DP yang ditahan." : byClinic === "waiting" ? "DP ditahan dan tidak hangus. Pasien memilih saldo atau uang kembali." : "DP masuk saldo pasien dan tidak hangus." },
    price: { patient: movePrice(x.priceNow, x.priceKept, false), clinic: movePrice(x.priceNow, x.priceKept, true) },
  })) : null);
  const members = toMembers(p.whole, (x) => ({ service: x.serviceName, when: `${time(x.startsAt, tz)}–${time(x.endsAt, tz)}` }));
  // A course (FF-8): every session that stands, in order; and friends of the same hour (FF-9).
  const dayOf = (d: Date) => localDate(d, tz);
  const session = (d: Date) => `${dateLabel(dayOf(d))} jam ${time(d, tz)}`;
  const course = p.mates.some((m) => m.kind === "course") ? [{ id: a.id, startsAt: a.startsAt, state: a.state as string, performerName: a.performerName }, ...p.mates.filter((m) => m.kind === "course")].sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime()) : [];
  const nth = course.findIndex((x) => x.id === a.id) + 1;
  const later = toMembers(p.later, (x) => ({ service: session(x.startsAt), when: `Sesi ${course.findIndex((y) => y.id === x.id) + 1}` }));
  const friends = toMembers(p.friends, (x) => ({ service: `${x.patientName}, ${x.serviceName}`, when: time(x.startsAt, tz) }));
  const movable = (list: Tied | null) => !!list?.every((x) => x.a.movable);
  const one = act === "ubah" && !a.movable ? (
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
      held={a.deposit?.state === "held" && a.deposit.id && p.dpPaidBy ? { id: a.deposit.id, paidBy: p.dpPaidBy, inDrawer: p.dpInDrawer } : null} amountText={heldAmount ? `DP ${rupiah(heldAmount.amount)}` : "DP"} />
  ) : visited ? (
    <FormSection id="tindakan" title="Pasien sudah datang" stacked>
      <p role="status" className="m-0 text-sm">{visitedText(visited === "here" ? "visited_here" : "visited_elsewhere")}</p>
      {join}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {(visited === "here" || p.clinic) && (a.now.getTime() >= a.startsAt.getTime() ? <VisitedForm ctx={p.ctx} id={a.id} lead={p.clinic} forfeits={p.dpForfeits} waits={shown === "waiting"} /> : <p className="m-0 text-sm text-muted-foreground">{`Janji bisa ditutup mulai ${time(a.startsAt, tz)} ${zone}.`}</p>)}
        {p.clinic && <Link href={`${self}?aksi=batal`} className={outline}><CalendarX aria-hidden="true" />Batalkan karena Klinik</Link>}
      </div>
    </FormSection>
  ) : change ? (
    <FormSection id="tindakan" title="Ubah Janji">
      {join}
      {a.state === "booked" && !here?.open && <FormRow label="Konfirmasi" help="Pasien sudah memastikan akan datang."><ConfirmForm ctx={p.ctx} id={a.id} /></FormRow>}
      {late && !here && <FormRow label="Pasien terlambat" help="Janji dan DP tetap, hanya jam datangnya yang berubah.">{lateLink}</FormRow>}
      <FormRow label="Pindah waktu" help="Pilih tanggal, jam, atau petugas lain."><Link href={`${self}?aksi=ubah`} className={outline}><CalendarClock aria-hidden="true" />Ubah Jadwal</Link></FormRow>
      {here && !here.open && a.now.getTime() >= a.startsAt.getTime() && <FormRow label="Layanan ini tidak dilakukan"><VisitedForm ctx={p.ctx} id={a.id} lead={false} forfeits={false} noDp /></FormRow>}
      {!here && <FormRow label="Pasien tidak datang" help={ready ? "Aplikasi bertanya dulu sebelum menandai." : undefined}>
        {ready ? <NoShowForm ctx={p.ctx} id={a.id} ask={noShowAsk(a.patientName, a.deposit) ?? noShowQuestion(a.patientName, heldAmount, a.deposit?.state === "held")} />
          : <p className="m-0 text-sm text-muted-foreground">{`Tidak Datang bisa ditandai mulai ${localDate(a.noShowFrom, tz) === p.today ? `${time(a.noShowFrom, tz)} ${zone}` : moment(a.noShowFrom, tz)}.`}</p>}
      </FormRow>}
      {invite && <FormRow label="Datang bersama teman" help={friendsNow.length ? `Sudah ${friendsNow.length + 1} orang, paling banyak ${MOST_FRIENDS}.` : "Teman di jam yang sama, dengan janji sendiri."}><Link href={`${self}?aksi=teman`} className={outline}><UserPlus aria-hidden="true" />Ajak Teman</Link></FormRow>}
      <FormRow label="Batal" help="Yang terjadi pada DP ditampilkan dulu."><Link href={`${self}?aksi=batal`} className={destructive}><CalendarX aria-hidden="true" />Batalkan</Link></FormRow>
    </FormSection>
  ) : null;
  const services = act === "teman" ? await offeredHere(a.branch.id) : [];
  const main = act === "teman" ? <AddFriend ctx={p.ctx} id={a.id} branch={a.branch.id} services={services} version={a.moveVersionId} name={a.patientName} when={moment(a.startsAt, tz)} date={p.day} back={self} />
    : later && act === "ubah" && movable(p.later) ? (
      <WholeOrOne what="Yang dipindah" n={later.length} title={`Sesi ${nth} dari ${course.length}`} labels={[`Sesi ini dan ${later.length - 1} berikutnya`, "Hanya sesi ini"]} start="satu"
        whole={<MoveCourse ctx={p.ctx} id={a.id} branch={a.branch.id} tz={tz} date={p.day} today={p.today} members={later} clinic={p.clinic} back={self} patient={a.patientId} minDays={null}
          hour={time(a.startsAt, tz).replace(".", ":")} gaps={p.later!.map((x, k) => (k === 0 ? 0 : daysBetween(dayOf(p.later![k - 1].a.startsAt), dayOf(x.a.startsAt))))} />}>{one}</WholeOrOne>)
    : friends && act === "ubah" && movable(p.friends) ? (
      <WholeOrOne what="Yang dipindah" n={friends.length} title={`Datang bersama, ${friends.length} orang`} labels={[`Semua (${friends.length} orang)`, "Hanya ini"]}
        whole={<MoveFriends ctx={p.ctx} id={a.id} branch={a.branch.id} tz={tz} date={p.day} today={p.today} members={friends} clinic={p.clinic} back={self} />}>{one}</WholeOrOne>)
    : members && act === "ubah" && movable(p.whole)
    ? <WholeOrOne what="Yang dipindah" n={members.length} whole={<MoveWhole ctx={p.ctx} id={a.id} branch={a.branch.id} tz={tz} date={p.day} today={p.today} members={members} clinic={p.clinic} back={self} />}>{one}</WholeOrOne>
    : members && act === "batal"
      ? <WholeOrOne what="Yang dibatalkan" n={members.length} whole={<CancelWhole ctx={p.ctx} id={a.id} members={members} clinic={p.clinic} back={self} />}>{one}</WholeOrOne>
      : one;
  const dp = (
    <FormSection title="DP" stacked>
      <p data-slot="deposit-now" className="m-0 text-sm [overflow-wrap:anywhere]">
        {whole(a.deposit ? depositNow(a.deposit, tz, a.now, change) : a.state === "held" && a.holdUntil && !lapsed ? `Menunggu DP sampai ${moment(a.holdUntil, tz)}.` : lapsed ? "DP tidak diterima sampai batas waktunya. Slot sudah dilepas." : "Tidak ada DP.")}
      </p>
      {p.desk && <HoldPanel ctx={p.ctx} role={p.role} a={a} desk={p.desk} lapsed={lapsed} today={p.today} />}
      {shown === "waiting" && !change && KASIR_READERS.has(p.role) && <div><Link href="/kasir/dp" className={outline}>Buka DP Perlu Diputuskan</Link></div>}
      {pay && <div><Link href={`/kasir/paket-saldo/${a.patientId}#dp`} className={cn(buttonVariants(), "no-underline")}><Banknote aria-hidden="true" />Terima DP di Kasir</Link></div>}
    </FormSection>
  );
  const start = [a.startsAt, ...visitMates.filter((m) => m.state === a.state).map((m) => m.startsAt)].reduce((x, y) => (y.getTime() < x.getTime() ? y : x));
  const answer = !p.write || act || course.length > 1 || start.getTime() <= a.now.getTime() ? null
    : a.state === "booked" || a.state === "confirmed" ? bookedText(start.toISOString(), a.branch.name, tz, zone)
    : a.state === "held" && !lapsed && a.holdUntil && !a.deposit ? heldText(start.toISOString(), a.holdUntil.toISOString(), a.branch.name, tz, zone)
    : null;
  const contact = (
    <FormSection title="Hubungi pasien" stacked>
      <div className="flex min-w-0 flex-wrap gap-2"><ContactLinks contact={p.contact} patientId={a.patientId} name={a.patientName} />{PAGE_MAKERS.includes(p.role) && <Link href={`/pasien/${a.patientId}?bagian=halaman-pasien#halaman-pasien`} className={outline}><Link2 aria-hidden="true" />Halaman Pasien</Link>}</div>
      {answer && <ReadyText bare name="Jawaban untuk pasien" text={answer} phone={p.contact.conversation ? null : p.contact.phone} />}
    </FormSection>
  );
  const before = p.before && <BeforeCard id={a.id} b={p.before} day={p.day} late={shortNotice(p.day, p.today, p.before.days) !== null} />;
  return (
    <>
      <PageTitle avatar back={asal ? { href: affectedHref(a.branch.id, asal.cause, asal.from, asal.to), label: "Janji Terdampak" } : { href: `/jadwal?${new URLSearchParams({ cabang: a.branch.id, tampilan: "hari", tanggal: p.day })}`, label: "Jadwal" }} title={a.patientName}
        status={lapsed ? { tone: "neutral", label: "Batas DP lewat" } : st} subtitle={`${moment(a.startsAt, tz).replace(` ${zone}`, "")}–${time(a.endsAt, tz)} ${zone}`} facts={facts}
        secondary={[
          ...((PROFILE_READERS as readonly string[]).includes(p.role) ? [{ label: "Profil Pasien", href: `/pasien/${a.patientId}`, icon: <UserRound /> }] : []),
          // she is here: what comes next is done on the board of the day
          ...(a.state === "arrived" && p.day === p.today && BOARD.includes(p.role) ? [{ label: "Buka Hari Ini", href: `/hari-ini?${new URLSearchParams({ cabang: a.branch.id })}`, icon: <CalendarDays /> }] : []),
        ]} />
      {q.hasil && Object.hasOwn(DONE, q.hasil) && <SuccessNotice message={DONE[q.hasil]} />}
      {(q.hasil === "tutup-saldo" || q.hasil === "tidak-datang") && p.write && <div><Link href={`/jadwal/baru?${new URLSearchParams({ cabang: a.branch.id, pasien: a.patientId })}`} className={outline}><CalendarPlus aria-hidden="true" />Buat Janji Baru</Link></div>}
      {joined && <p className="m-0 text-sm">{`Janji ini ikut kunjungan pasien yang datang ${time(joined.checkedInAt, tz)} ${zone}. `}{BOARD.includes(p.role) && joined.open && <Link href={`/hari-ini?${new URLSearchParams({ cabang: a.branch.id })}`} className={tint}>Buka Hari Ini</Link>}</p>}
      {(q.hasil === "dibuat" || q.hasil === "dibuat-kontrol") && p.write && a.state !== "cancelled" && (
        <div><Link href={`/jadwal/baru?${new URLSearchParams({ cabang: a.branch.id, pasien: a.patientId, tanggal: p.day, setelah: a.endsAt.toISOString() })}`} className={outline}><CalendarPlus aria-hidden="true" />Tambah Janji untuk Pasien Ini</Link></div>
      )}
      {visitMates.length > 0 && !act && (
        <FormSection id="kedatangan" title="Layanan lain di kedatangan ini" stacked>
          <ul className="m-0 grid min-w-0 list-none gap-2 p-0 text-sm">
            {visitMates.map((m) => (
              <li key={m.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-semibold tabular-nums">{`${time(m.startsAt, tz)}–${time(m.endsAt, tz)}`}</span>
                <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">{`${m.serviceName} · ${m.performerName}`}</span>
                <Link href={`/jadwal/${m.id}`} className={tint}>Buka<span className="sr-only">{` ${m.serviceName}`}</span></Link>
              </li>
            ))}
          </ul>
          {change && <p className="m-0 text-sm text-muted-foreground">Ubah Jadwal dan Batalkan bisa untuk semuanya sekaligus. Saat pasien datang, semua layanan tercatat datang.</p>}
        </FormSection>
      )}
      {course.length > 1 && !act && (
        <FormSection id="rangkaian" title={`Sesi ${nth} dari ${course.length}`} stacked>
          <ol className="m-0 grid min-w-0 list-none gap-2 p-0 text-sm">
            {course.map((x, k) => (
              <li key={x.id} aria-current={x.id === a.id ? "true" : undefined} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className={x.id === a.id ? "font-semibold tabular-nums" : "tabular-nums"}>{`${k + 1}. ${session(x.startsAt)}`}</span>
                <span className="min-w-0 flex-1 basis-40 text-muted-foreground [overflow-wrap:anywhere]">{[x.performerName, x.state === "arrived" && "sudah datang"].filter(Boolean).join(", ")}</span>
                {x.id !== a.id && <Link href={`/jadwal/${x.id}`} className={tint}>Buka<span className="sr-only">{` sesi ${k + 1}`}</span></Link>}
              </li>
            ))}
          </ol>
          {p.write && course.some((x) => x.state !== "arrived" && x.startsAt.getTime() > a.now.getTime()) && <CopyText name="Pesan jadwal" label="Salin Pesan" text={courseText(a.patientName, a.branch.name, course.filter((x) => x.startsAt.getTime() > a.now.getTime()).map((x) => `${session(x.startsAt)} ${zone}`))} />}
        </FormSection>
      )}
      {friendsNow.length > 0 && !act && (
        <FormSection id="bersama" title="Datang bersama" stacked>
          <ul className="m-0 grid min-w-0 list-none gap-2 p-0 text-sm">
            {friendsNow.map((m) => (
              <li key={m.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-semibold tabular-nums">{time(m.startsAt, tz)}</span>
                <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">{`${m.patientName} · ${m.performerName}${m.state === "arrived" ? " · sudah datang" : ""}`}</span>
                <Link href={`/jadwal/${m.id}`} className={tint}>Buka<span className="sr-only">{` janji ${m.patientName}`}</span></Link>
              </li>
            ))}
          </ul>
          {change && <p className="m-0 text-sm text-muted-foreground">Ubah Jadwal bisa untuk semuanya sekaligus. Batalkan hanya untuk janji ini, yang lain tetap.</p>}
        </FormSection>
      )}
      {!act && <Suspense fallback={null}><AskedHere ctx={p.ctx} appointment={a.id} /></Suspense>}
      <AfterControl done={q.hasil} role={p.role} patient={a.patientId} />
      {a.movedFrom && (
        <p className="m-0 text-sm">{`Dipindah dari ${moment(a.movedFrom.startsAt, tz)}. ${oldDp ?? ""} `}<Link href={`/jadwal/${a.movedFrom.id}`} className={tint}>Buka Janji Lama</Link></p>
      )}
      {a.movedTo && <p className="m-0 text-sm">Janji ini sudah dipindah. <Link href={`/jadwal/${a.movedTo}`} className={tint}>Buka Janji Baru</Link></p>}
      {a.unstaffed && <ReplacePanel ctx={p.ctx} id={a.id} patient={a.patientName} performer={a.performerName} options={p.replacements} held={a.state === "held"} />}
      {(a.permitExpired || p.permitInvalid) && <PermitWarning name={a.performerName} date={p.day} invalid={!a.permitExpired} />}
      {late && act === "ubah" && <div role="note" className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 p-3 text-sm"><span className="min-w-0">Pasien masih bisa datang hari ini? Janji dan DP-nya tetap.</span>{lateLink}</div>}
      {main ? <FormColumns record={!act} side={p.write && <>{dp}{act ? null : before}{contact}</>}>{main}</FormColumns> : p.write ? <FormColumns side={contact}>{dp}{before}</FormColumns> : before}
    </>
  );
}

export default function JanjiPage(props: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Announcer>
        <Announcement />
        <Suspense fallback={<LoadingList rows={4} label="Memuat janji" record />}><Body {...props} /></Suspense>
      </Announcer>
    </main>
  );
}
