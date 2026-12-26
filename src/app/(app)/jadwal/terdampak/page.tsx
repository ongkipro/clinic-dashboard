// Janji Terdampak (FF-2, 0495; PLAN rank 18; UX-33, PR-48): a person, a room or a device drops out. Without a cause: what is out now, with the
// appointments it still touches, and a check of a plan. With one: its appointments as a worklist, from what a colleague can take over to what is settled.
// The app contacts nobody: the messages are for copying. The five booking writers; owner, Admin Pusat and Central CS pick any branch, the others their own.
import { CalendarOff, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { RowMenu, WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle, RowList } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { Button } from "../../../../components/ui/button";
import { CopyText } from "../../../../components/ui/copy-text";
import { Disclosure } from "../../../../components/ui/disclosure";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_LABEL, SECTION_H2, SURFACE_CARD } from "../../../../components/ui/form-styles";
import { StateTile } from "../../../../components/ui/state-tile";
import { LoadingList, SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import type { AffectedCause } from "../../../../modules/scheduling/appointments/appointments";
import type { AffectedRow } from "../../../../modules/scheduling/outages/outages";
import { callLine, PatientNumber } from "../daftar/besok";
import { Empty, hours, outline } from "../daftar/view";
import { affectedFrom, affectedHref, causeValue, downText } from "../janji-text";
import { dateText, dayLabel, localDate, rupiah } from "../labels";
import { loadTerdampak, type Query } from "./data";
import { KEEPERS, KIND_WORD, longAt, movedText, offersText, outageTime, replacedText, shortAt } from "./model";
import { EndOutage, HandBack, NoteButton, OfferTimes, SwapForm } from "./work";
import { AskBranch } from "../../pembelian/frame";

export const metadata: Metadata = { title: "Janji Terdampak" };
type Q = Query & { hasil?: string };
type Ok = Extract<Awaited<ReturnType<typeof loadTerdampak>>, { kind: "ok" }>;
const HEAD = { title: "Janji Terdampak", subtitle: "Petugas, ruang, atau alat yang tidak bisa dipakai, dan janji pasien yang terkena." };
const SAID: Record<string, string> = { dicatat: "Tercatat. Jamnya sudah tertutup untuk janji baru, juga di booking online.", waktu: "Waktu berhalangan diubah." };
const catat = (branch: string, c?: AffectedCause, ubah?: string) => `/jadwal/terdampak/catat?${new URLSearchParams({ cabang: branch, ...(c ? { sebab: causeValue(c) } : {}), ...(ubah ? { ubah } : {}) })}`;

const dpText = (r: AffectedRow) => {
  if (!r.deposit) return "Tidak ada DP yang ditahan.";
  const amount = r.deposit.amount === null ? "DP" : `DP ${rupiah(r.deposit.amount)}`;
  switch (r.deposit.result) {
    case "waiting": return `${amount} tidak hangus: pasien memilih saldo atau uang kembali.`;
    case "moved_to_balance": return `${amount} masuk saldo pasien.`;
    case "forfeited": return `${amount} hangus.`;
    default: return `${amount} perlu dilihat di halaman janjinya.`;
  }
};

/** What is out: the records, and what the roster, the room list or the logbook already closed while appointments still stand on it. */
function Out({ p, only }: { p: Ok; only?: AffectedCause }) {
  const tz = p.branch.timezone;
  const mine = (x: { kind: string; id: string }) => !only || (x.kind === only.kind && x.id === only.id);
  const out = p.out.filter((o) => mine({ kind: o.kind, id: o.resourceId }));
  const down = p.down.filter((x) => mine(x) && !(x.cause === "out" && out.some((o) => o.kind === x.kind && o.resourceId === x.id)));
  if (out.length + down.length === 0) return null;
  return (
    <section aria-labelledby="berhalangan" className="grid min-w-0 gap-2">
      <h2 id="berhalangan" className={only ? "sr-only" : SECTION_H2}>Sedang atau akan berhalangan</h2>
      <RowList label="Berhalangan">
        {out.map((o) => {
          const c = { kind: o.kind, id: o.resourceId };
          const n = p.down.filter((x) => x.kind === o.kind && x.id === o.resourceId).reduce((s, x) => s + x.count, 0);
          return (
            <WorkRow key={o.id} person={o.kind === "staff"} staffId={o.kind === "staff" ? o.id : undefined} name={o.name} badge={<StatusBadge tone="warning">{o.from > p.now ? "Akan berhalangan" : o.kind === "staff" ? "Tidak bisa bertugas" : "Tidak bisa dipakai"}</StatusBadge>}
              detail={[outageTime(o, p.today, tz, p.now), n > 0 ? `${n} janji perlu diurus` : "tidak ada janji tersisa", `dicatat ${o.by}${o.branch ? ` di ${o.branch}` : ""}`, o.note].filter(Boolean).join(" · ")}
              next={!only && <Link href={affectedHref(p.branch.id, c, localDate(o.from, tz) > p.today ? localDate(o.from, tz) : undefined)} className={outline}>{n > 0 ? "Urus Janji" : "Lihat"}<span className="sr-only">{` ${o.name}`}</span></Link>}
              more={<><EndOutage ctx={p.ctx} branch={p.branch.id} id={o.id} name={o.name} /><RowMenu label={`Aksi lain untuk ${o.name}`} links={[{ label: "Ubah Waktu", href: catat(p.branch.id, c, o.id) }]} /></>} />
          );
        })}
        {down.map((x) => (
          <WorkRow key={`${x.kind}${x.id}${x.cause}`} person={x.kind === "staff"} staffId={x.kind === "staff" ? x.id : undefined} name={x.name} badge={<StatusBadge tone="warning">{x.cause === "away" ? "Tidak hadir" : "Masih ada janji"}</StatusBadge>} detail={`${downText(x)} · ${x.count} janji perlu diurus`}
            next={only ? x.cause === "away" && KEEPERS.includes(p.role) && <Link href={`/jadwal-staf?${new URLSearchParams({ cabang: p.branch.id, minggu: localDate(x.firstAt, tz), staf: x.id })}#cuti`} className={outline}>Lihat Cuti &amp; Izin<span className="sr-only">{` ${x.name}`}</span></Link> : <Link href={affectedHref(p.branch.id, { kind: x.kind, id: x.id }, localDate(x.firstAt, tz), localDate(x.lastAt, tz))} className={outline}>Urus Janji<span className="sr-only">{` ${x.name}`}</span></Link>} />
        ))}
      </RowList>
    </section>
  );
}

function Check({ p }: { p: Ok }) {
  const opt = (kind: AffectedCause["kind"], group: string, rows: { id: string; name: string; active?: boolean; left?: boolean }[]) =>
    rows.map((x) => ({ value: causeValue({ kind, id: x.id }), label: x.active === false ? `${x.name} (nonaktif)` : x.left ? `${x.name} (tidak lagi di cabang ini)` : x.name, group }));
  return (
    <form method="get" action="/jadwal/terdampak" aria-label="Cari janji terdampak" key={`${p.branch.id}|${p.cause ? causeValue(p.cause) : ""}|${p.from}|${p.to}`} className={`${SURFACE_CARD} @container min-w-0`}>
      <input type="hidden" name="cabang" value={p.branch.id} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-end gap-4 @min-[36rem]:grid-cols-2 @min-[52rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
        <div className="grid min-w-0 gap-1.5 @min-[36rem]:col-span-2 @min-[52rem]:col-span-1">
          <label htmlFor="sebab" className={FIELD_LABEL}>Periksa janji petugas, ruang, atau alat</label>
          <FormSelect id="sebab" name="sebab" required requiredMessage="Pilih petugas, ruang, atau alat." placeholder="Pilih salah satu" defaultValue={p.cause ? causeValue(p.cause) : ""}
            options={[{ value: "", label: "Pilih salah satu", disabled: true }, ...opt("staff", "Petugas", p.options.performers), ...opt("room", "Ruang", p.options.rooms), ...opt("device", "Alat", p.options.devices)]} />
        </div>
        <div className="grid min-w-0 gap-1.5"><label htmlFor="dari" className={FIELD_LABEL}>Dari tanggal</label><FormDatePicker id="dari" name="dari" min={p.today} defaultValue={p.from} /></div>
        <div className="grid min-w-0 gap-1.5"><label htmlFor="sampai" className={FIELD_LABEL}>Sampai tanggal</label><FormDatePicker id="sampai" name="sampai" min={p.today} defaultValue={p.to} /></div>
        <Button type="submit" variant="outline" className="@min-[36rem]:col-start-2 @min-[36rem]:justify-self-end @min-[52rem]:col-start-auto"><Search aria-hidden="true" />Lihat Janji</Button>
      </div>
    </form>
  );
}

function Group({ id, title, note, children }: { id: string; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-2">
      <div className="grid min-w-0 gap-0.5"><h2 id={id} className={SECTION_H2}>{title}</h2>{note && <p className={FIELD_HINT}>{note}</p>}</div>
      {children}
    </section>
  );
}

function Worklist({ p, cause }: { p: Ok; cause: AffectedCause }) {
  const tz = p.branch.timezone, { swap, offer, tell, done, plan } = p.work;
  const staff = cause.kind === "staff", word = KIND_WORD[cause.kind];
  const from = encodeURIComponent(affectedFrom(cause, p.from, p.to));
  const change = (r: AffectedRow) => (["booked", "confirmed"].includes(r.state) ? [{ label: "Ubah Jadwal", href: `/jadwal/${r.id}?aksi=ubah&asal=${from}` }, { label: "Batalkan", href: `/jadwal/${r.id}?aksi=batal&asal=${from}` }] : [{ label: "Buka Janji", href: `/jadwal/${r.id}` }]);
  const calls = (r: AffectedRow) => (r.calls > 0 && r.callAt ? callLine({ n: r.calls, lastAt: r.callAt, lastBy: r.callBy ?? "" }, tz) : "");
  const mark = (r: AffectedRow) => (r.phase === "here" ? <StatusBadge tone="success">Sudah datang</StatusBadge> : r.calls > 0 ? <StatusBadge tone="warning">Tidak diangkat</StatusBadge> : <StatusBadge tone="neutral">Belum dihubungi</StatusBadge>);
  const lead = (r: AffectedRow) => `${dayLabel(localDate(r.startsAt, tz))} · ${hours(r, tz)}`;
  const work = swap.length + offer.length + tell.length + done.length;
  const people = [...new Map(swap.flatMap((r) => r.options.map((o) => [o.id, o.name] as const)))].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "id"));
  const all = p.rows.length;
  const range = `${dateText(p.from)}${p.to === p.from ? "" : ` sampai ${dateText(p.to)}`} · ${p.branch.name}`;
  return (
    <>
      <p role="status" className="m-0 text-sm font-medium">{work > 0 ? `${done.length} dari ${work} janji beres` : all > 0 ? `${all} janji pada rentang ini` : "Tidak ada janji mendatang yang terkena pada rentang ini."}<span className="font-normal text-muted-foreground">{` · ${range}`}</span></p>
      {swap.length > 0 && (
        <Group id="bisa" title={`${staff ? "Bisa diganti" : `Bisa pindah ${word.toLowerCase()}`} (${swap.length})`} note={staff ? "Ada petugas yang kosong pada jam yang sama. Jam dan DP pasien tetap." : "Ada tempat sejenis yang kosong pada jam yang sama. Pasien tidak perlu dikabari."}>
          <SwapForm ctx={p.ctx} branch={p.branch.id} today={p.today} staff={staff} word={word} people={people} rows={swap.map((r) => ({
            id: r.id, name: r.patientName, mrn: r.patientMrn, when: lead(r), what: staff ? r.serviceName : `${r.serviceName} · ${r.performerName}`, here: r.phase === "here", free: r.options.map((o) => o.id),
            to: staff ? r.options.length > 2 ? `${r.options.slice(0, 2).map((o) => o.name).join(", ")}, ${r.options.length - 2} lagi` : r.options.map((o) => o.name).join(", ") : r.place ?? "",
          }))} />
        </Group>
      )}
      {offer.length > 0 && (
        <Group id="tawarkan" title={`Tawarkan jam lain (${offer.length})`} note={`${staff ? "Tidak ada pengganti yang kosong" : "Tidak ada tempat sejenis yang kosong"} pada jam itu. Hubungi pasien, lalu tekan jam yang dipilihnya.`}>
          <RowList label="Tawarkan jam lain">
            {offer.map((r) => {
              const times = p.times[r.id] ?? [];
              const can = r.state === "booked" || r.state === "confirmed";
              return (
                <WorkRow key={r.id} person name={r.patientName} href={`/jadwal/${r.id}`} lead={lead(r)} badge={mark(r)} detail={[r.patientMrn, r.serviceName, calls(r)].filter(Boolean).join(" · ")}
                  next={<PatientNumber a={r} contact={p.contact[r.patientId]} />}
                  more={r.phase === "here" ? <RowMenu label={`Aksi lain untuk ${r.patientName}`} links={change(r)} /> : <>
                    <CopyText size="sm" label="Salin Pesan" name={`pesan untuk ${r.patientName}`} text={offersText(p.branch.name, r.startsAt, tz, times)} />
                    <NoteButton ctx={p.ctx} id={r.id} name={r.patientName} seen={r.seen} />
                    <RowMenu label={`Aksi lain untuk ${r.patientName}`} links={change(r)} />
                  </>}>
                  {can && (times.length > 0
                    ? <OfferTimes ctx={p.ctx} id={r.id} name={r.patientName} from={longAt(r.startsAt, tz)} dp={dpText(r)} shown={r.deposit?.result ?? "none"} times={times.map((t) => ({ at: t.startsAt.toISOString(), staff: t.staffId, who: t.name, label: shortAt(t.startsAt, tz), long: longAt(t.startsAt, tz) }))} />
                    : <p className={FIELD_HINT}>{r.versionId ? "Belum ada jam kosong sampai seminggu sesudahnya. Pilih hari lain lewat Ubah Jadwal." : "Layanan ini tidak lagi ditawarkan di cabang ini. Batalkan, lalu buat janji baru."}</p>)}
                  {r.phase === "here" && <p className={FIELD_HINT}>Pasien sudah menunggu di klinik. Bicarakan langsung: tunggu, hari lain, atau layanan lain.</p>}
                </WorkRow>
              );
            })}
          </RowList>
        </Group>
      )}
      {tell.length > 0 && (
        <Group id="kabari" title={`Sudah diganti, kabari pasien (${tell.length})`} note="Bila pasien tidak mau dengan penggantinya, ubah jadwalnya atau batalkan. DP tidak hangus.">
          <RowList label="Sudah diganti, kabari pasien">
            {tell.map((r) => (
              <WorkRow key={r.id} person name={r.patientName} href={`/jadwal/${r.id}`} lead={lead(r)} badge={mark(r)} detail={[r.patientMrn, r.serviceName, `sekarang dengan ${r.performerName}`, calls(r)].filter(Boolean).join(" · ")}
                next={<PatientNumber a={r} contact={p.contact[r.patientId]} />}
                more={<>
                  <CopyText size="sm" label="Salin Pesan" name={`pesan untuk ${r.patientName}`} text={replacedText(p.branch.name, r.startsAt, tz, r.performerName)} />
                  <NoteButton ctx={p.ctx} id={r.id} name={r.patientName} seen={r.seen} />
                  <NoteButton agreed ctx={p.ctx} id={r.id} name={r.patientName} seen={r.seen} />
                  {r.back && <HandBack ctx={p.ctx} branch={p.branch.id} today={p.today} id={r.id} name={r.patientName} staff={cause.id} staffName={p.causeName} />}
                  <RowMenu label={`Aksi lain untuk ${r.patientName}`} links={change(r)} />
                </>} />
            ))}
          </RowList>
        </Group>
      )}
      {done.length > 0 && (
        <Disclosure tone="heading" summary="Sudah beres" count={done.length} open={swap.length + offer.length + tell.length === 0}>
          <RowList label="Sudah beres">
            {done.map((r) => {
              const waits = r.deposit?.result === "waiting" && (r.how === "moved" || r.how === "cancelled");
              return (
                <WorkRow key={r.id} person name={r.patientName} href={`/jadwal/${r.to?.id ?? r.id}`} lead={lead(r)}
                  badge={<StatusBadge tone={r.how === "cancelled" || r.how === "no_show" ? "neutral" : "success"}>{r.how === "moved" ? "Dipindah" : r.how === "cancelled" ? "Dibatalkan" : r.how === "no_show" ? "Tidak datang" : r.how === "placed" ? `Pindah ${word.toLowerCase()}` : r.state === "arrived" ? "Sudah datang" : "Setuju"}</StatusBadge>}
                  detail={[r.patientMrn, r.serviceName, r.to ? `ke ${shortAt(r.to.startsAt, tz)} dengan ${r.to.name}` : r.how === "replaced" ? `dengan ${r.performerName}` : r.how === "placed" ? `sekarang di ${r.places ?? "tempat lain"}` : ""].filter(Boolean).join(" · ")}
                  next={<>
                    {waits && <Link href={`/jadwal/${r.id}`} className={outline}>Pilihan DP<span className="sr-only">{` ${r.patientName}`}</span></Link>}
                    {r.to && r.to.startsAt > p.now && <CopyText size="sm" label="Salin Pesan" name={`pesan untuk ${r.patientName}`} text={movedText(p.branch.name, r.to.startsAt, tz, r.to.name)} />}
                    {r.back && <HandBack ctx={p.ctx} branch={p.branch.id} today={p.today} id={r.id} name={r.patientName} staff={cause.id} staffName={p.causeName} />}
                  </>} />
              );
            })}
          </RowList>
        </Disclosure>
      )}
      {plan.length > 0 && (
        <Group id="rencana" title={`Janji ${p.causeName} yang masih berjalan (${plan.length})`} note={work > 0 ? "Di luar waktu berhalangan, jadi tidak terkena." : "Belum ada yang perlu diubah. Bila memang tidak bisa bertugas atau dipakai, catat dulu supaya jamnya tertutup dan daftar ini bisa dikerjakan."}>
          <RowList label="Janji yang masih berjalan">
            {plan.map((r) => <WorkRow key={r.id} person name={r.patientName} href={`/jadwal/${r.id}`} lead={lead(r)} detail={[r.patientMrn, r.serviceName, staff ? "" : r.performerName].filter(Boolean).join(" · ")} next={<Link href={`/jadwal/${r.id}?asal=${from}`} className={outline}>Buka<span className="sr-only">{` ${r.patientName}`}</span></Link>} />)}
          </RowList>
        </Group>
      )}
    </>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadTerdampak(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "no-branch") return <ListPage as="section" {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage as="section" {...HEAD} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal/terdampak" keep={q} ask="Cabang mana yang ingin dilihat?" about="Halaman ini dibaca per cabang." /></ListPage>;
  if (p.kind !== "ok") return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "janji terdampak", page: "/jadwal/terdampak", role: p.kind === "forbidden" ? p.role : undefined }} />;
  const { cause } = p;
  const quiet = p.out.length + p.down.length === 0;
  const closed = cause && (p.out.some((o) => o.kind === cause.kind && o.resourceId === cause.id) || p.down.some((x) => x.kind === cause.kind && x.id === cause.id));
  return (
    <Announcer>
      {cause
        ? <PageTitle title={p.causeName} subtitle={`${KIND_WORD[cause.kind]} · Janji yang terkena`} back={{ href: affectedHref(p.branch.id, null), label: "Janji Terdampak" }}
            action={closed || p.options.performers.some((x) => x.left && x.id === cause.id) ? undefined : { label: cause.kind === "staff" ? "Catat Tidak Bisa Bertugas" : "Catat Tidak Bisa Dipakai", href: catat(p.branch.id, cause), icon: <CalendarOff /> }} />
        : <PageTitle {...HEAD} action={{ label: "Catat Berhalangan", href: catat(p.branch.id), icon: <CalendarOff /> }} />}
      <Announcement />
      {Object.hasOwn(SAID, q.hasil ?? "") && <SuccessNotice message={SAID[q.hasil!]} />}
      {!cause && <div className="min-w-0 empty:hidden"><BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/terdampak" /></div>}
      {p.unknown && <Empty message="Petugas, ruang, atau alat itu tidak ada di cabang ini, atau tidak punya janji mendatang. Pilih dari daftar." />}
      {!cause && quiet && !p.unknown && <Empty art={<StateTile of="search" />} message="Semua petugas, ruang, dan alat bisa dipakai. Bila ada yang mendadak berhalangan, tekan Catat Berhalangan: jamnya langsung tertutup dan janjinya muncul di sini." />}
      <Out p={p} only={cause ?? undefined} />
      {cause && <Worklist p={p} cause={cause} />}
      {cause && p.rows.length === 0 && !closed && cause.kind === "staff" && KEEPERS.includes(p.role) && (
        <p className="m-0 text-sm"><Link href={`/jadwal-staf?${new URLSearchParams({ cabang: p.branch.id, minggu: p.from, staf: cause.id, dari: p.from, sampai: p.to })}#catat-cuti`}>Catat Cuti atau Izin untuk {p.causeName}</Link></p>
      )}
      <Check p={p} />
      <WorklistRefresh />
    </Announcer>
  );
}

export default function JanjiTerdampakPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle {...HEAD} /><LoadingList rows={4} label="Memuat janji terdampak" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
