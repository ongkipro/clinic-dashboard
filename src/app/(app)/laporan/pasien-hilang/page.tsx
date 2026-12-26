// Laporan ▸ Pasien yang Hilang (PF-6): the names behind "Pasien aktif yang tidak datang lagi" (K21) and who keeps patients. CS works the first view every week: who may
// be called now stands in one list, who has a reason not to be called in the other. The second view is for owner and manager, and never a basis for pay.
import { connection } from "next/server";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { DataTable } from "../../../../components/templates/data-table";
import { KpiRow, ListPage } from "../../../../components/templates/templates";
import { SecondTrack } from "../../../../components/templates/own-tabs";
import { mayOpen } from "../../../../lib/may-open";
import { rupiah } from "../../../../modules/approvals/inbox";
import { FEW, heldBy, type Lost, LOST_MAX, type LostRow, RETURN_BY, type Return, type ReturnBy } from "../../../../modules/reporting/lost";
import { dayText, DONE_OUTCOME } from "../../lead/labels";
import { BACK } from "../notes";
import { address, type Asked, asked, loadLost, type Q } from "./data";
import { PeopleTable, type Person } from "./forms";
import { BY, PATH, READERS, RETURN_READERS, TITLE, WHY } from "./labels";

export const metadata: Metadata = { title: TITLE };
const link = "font-medium text-primary underline underline-offset-2";
const num = new Intl.NumberFormat("id-ID");
const local = (iso: string) => dayText(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(iso)));
const share = (n: number, of: number) => `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format((n / of) * 100)}%`;

function state(r: LostRow, now: number): Person["state"] {
  const why = heldBy(r, now);
  if (!why) return null;
  const detail = why === "has_task" ? `${r.task!.who ?? (r.task!.queue === "bc" ? "BC" : "CS")}, ${dayText(r.task!.due_on)}` : why === "has_appointment" ? local(r.next_on!) : why === "came_back" ? local(r.here_since!)
    : why === "just_called" ? `${r.called!.outcome ? `${DONE_OUTCOME[r.called!.outcome] ?? "Selesai"}, ` : ""}${local(r.called!.on)}` : undefined;
  return { text: WHY[why], tone: why === "stopped" ? "warning" : why === "has_appointment" || why === "came_back" ? "success" : "neutral", detail };
}
export function people(rows: LostRow[], asOf: string, now: number): Person[] {
  return rows.map((r) => ({
    id: r.patient_id, name: r.name, mrn: r.mrn, last: dayText(r.last_on), ago: `${num.format(Math.round((Date.parse(asOf) - Date.parse(r.last_on)) / 86_400_000))} hari lalu`, branch: r.branch, treatment: r.treatment ?? "", performer: r.performer ?? "",
    spent: r.spent_known ? rupiah(r.spent ?? 0) : null, sessions: r.sessions, bc: r.bc, state: state(r, now),
  }));
}

function Names({ l, a, ctx, role, now }: { l: Lost; a: Asked; ctx: React.ComponentProps<typeof PeopleTable>["ctx"]; role: string; now: number }) {
  const free = l.rows.filter((r) => heldBy(r, now) === null), held = l.rows.filter((r) => heldBy(r, now) !== null);
  const all = a.held ? held : free, shown = all.slice(0, LOST_MAX);
  const paid = free.filter((r) => r.sessions > 0).length;
  return (
    <>
      <KpiRow items={[
        { label: "Pasien hilang", value: num.format(l.lost), basis: `${l.active > 0 ? `${share(l.lost, l.active)} dari ` : ""}${num.format(l.active)} pasien yang datang dalam 12 bulan` },
        { label: "Bisa dihubungi", value: num.format(free.length), basis: "Belum ada tindak lanjut, janji, atau larangan" },
        { label: "Masih punya sesi paket", value: num.format(paid), basis: "Dari yang bisa dihubungi, sudah dibayar dan belum dipakai" },
      ]} />
      <SecondTrack label="Daftar pasien" items={[{ label: "Bisa dihubungi", href: address({ ...a, held: false }), active: !a.held, count: free.length }, { label: "Tidak dihubungi sekarang", href: address({ ...a, held: true }), active: a.held, count: held.length }]} />
      {shown.length === 0
        ? <p className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-6 text-sm text-muted-foreground">{a.held ? "Tidak ada pasien hilang yang sedang ditahan." : <>Semua pasien yang hilang sudah punya tindak lanjut, janji, atau alasan untuk tidak dihubungi. {mayOpen(role, "/lead?segmen=tindak-lanjut") && <Link className={link} href="/lead?segmen=tindak-lanjut">Buka Tindak Lanjut</Link>}</>}</p>
        : <PeopleTable key={`${a.held}|${a.branch}|${l.as_of}`} ctx={ctx} rows={people(shown, l.as_of, now)} tick={!a.held} money={role !== "central_cs"} branches={l.branch_id === null} caption={a.held ? "Pasien hilang yang tidak dihubungi sekarang" : "Pasien hilang yang bisa dihubungi"} open={mayOpen(role, "/pasien")} />}
      {all.length > shown.length && <p className="m-0 text-sm text-muted-foreground">{`${LOST_MAX} pasien yang terakhir hilang dari ${num.format(all.length)}. ${a.held ? "" : "Yang berikutnya muncul setelah tindak lanjut ini dibuat."}`}</p>}
    </>
  );
}

function Back({ r, by }: { r: Return; by: ReturnBy }) {
  const of = (n: number, seen: number) => (seen >= FEW ? <><strong className="font-semibold">{share(n, seen)}</strong><span className="block text-xs text-muted-foreground">{`${num.format(n)} pasien`}</span></> : `${num.format(n)} pasien`);
  return (
    <DataTable caption={`Pasien yang kembali menurut ${BY[by].column.toLowerCase()}`} rows={r.rows} rowKey={(x) => x.key} columns={[
      { id: "nama", label: BY[by].column, cell: (x) => x.name ?? "Tanpa nama" },
      { id: "dilayani", label: "Pasien", numeric: true, cell: (x) => num.format(x.seen) },
      { id: "d30", label: "30 hari", numeric: true, cell: (x) => of(x.d30, x.seen) },
      { id: "d60", label: "60 hari", numeric: true, cell: (x) => of(x.d60, x.seen) },
      { id: "d90", label: "90 hari", numeric: true, cell: (x) => of(x.d90, x.seen) },
      { id: "sama", label: BY[by].same, numeric: true, cell: (x) => num.format(x.same) },
      { id: "lain", label: by === "service" ? "Untuk tindakan lain" : "Kembali ke orang lain", numeric: true, cell: (x) => num.format(x.d90 - x.same) },
    ]} />
  );
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  await connection(); // the time below is the time of the request
  const a = asked(await searchParams);
  const d = await loadLost(a);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "permission", object: a.back ? "pasien yang kembali" : "pasien yang hilang", page: PATH, roles: a.back ? [...RETURN_READERS] : [...READERS], role: d.role }} />;
  const now = new Date().getTime(); // request time, in an async server component
  const empty = d.lost ? d.lost.lost === 0 : d.ret!.rows.length === 0;
  return (
    <ListPage as="section" title={TITLE} back={BACK}
      subtitle={d.lost ? `Tidak datang ${d.lost.dormant_days} hari atau lebih, per ${dayText(d.lost.as_of)}.` : `Pasien yang dilayani ${dayText(d.ret!.from)} sampai ${dayText(d.ret!.to)}, dan apakah mereka datang lagi.`}
      tabsLabel="Bagian" tabs={d.mayReturn ? [{ label: "Yang Hilang", href: address({ day: a.day, branch: a.branch }), active: !a.back }, { label: "Yang Kembali", href: address({ day: a.day, branch: a.branch, back: true }), active: a.back }] : undefined}
      toolbar={d.branches.length > 1 || a.back ? (
        <div data-slot="toolbar" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          {a.back && <SecondTrack label="Menurut" items={RETURN_BY.map((by) => ({ label: BY[by].tab, href: address({ ...a, by }), active: by === a.by }))} />}
          <BranchSelect all ctx={{ b: "" }} branches={d.branches} active={a.branch ?? ""} path={PATH} keep={Object.fromEntries(new URLSearchParams(address({ ...a, branch: null }).split("?")[1] ?? ""))} />
        </div>
      ) : undefined}
      state={empty ? { kind: "empty", message: d.lost ? (d.lost.active === 0 ? "Belum ada pasien yang datang dalam 12 bulan terakhir." : "Tidak ada pasien yang hilang. Semua yang datang dalam 12 bulan ini masih datang.") : "Belum ada pasien yang 90 harinya sudah lewat. Angkanya muncul setelah klinik mencatat kunjungan lebih dari 90 hari." } : { kind: "rows" }}>
      {d.lost ? <Names l={d.lost} a={a} ctx={d.ctx} role={d.role} now={now} /> : <Back r={d.ret!} by={a.by} />}
      <p className="m-0 max-w-[80ch] text-xs leading-relaxed text-muted-foreground">
        {d.lost ? "Angkanya sama dengan Pasien aktif yang tidak datang lagi di Laporan Pasien. Batas harinya diatur di Pengaturan."
          : `Satu pasien dihitung sekali untuk setiap ${a.by === "service" ? "tindakan pertama" : "orang"}. Di bawah ${FEW} pasien persennya tidak ditulis. Angka ini untuk memperbaiki pelayanan, bukan dasar gaji atau bonus: jenis tindakan dan jadwal ikut menentukan kapan pasien datang lagi.`}
      </p>
    </ListPage>
  );
}

export default function PasienHilangPage({ searchParams }: { searchParams: Promise<Q> }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<ListPage as="section" title={TITLE} back={BACK} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense></main>;
}
