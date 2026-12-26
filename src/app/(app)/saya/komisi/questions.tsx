// The month's treatments, what is not commission yet and the questions about it (MF-4), below the counted lines of Komisi Saya. No patient is named.
import Link from "next/link";
import { ShowMore } from "../../../../components/dashboard/section-card";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { buttonVariants } from "../../../../components/ui/button";
import { Card, CardContent, CardHeader } from "../../../../components/ui/card";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { CommissionQuestion, MyTreatment } from "../../../../modules/commission/commission";
import { moment } from "../../ruang/record-text";
import { day, month, rp } from "../../komisi/labels";
import { perTreatment, waiting } from "./stand";

const small = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const ask = `${buttonVariants({ variant: "outline", size: "sm" })} no-underline`;
const Head = ({ id, title, note }: { id: string; title: string; note?: string }) => (
  <CardHeader className="border-b py-4 [.border-b]:pb-4"><h2 id={id} className="m-0 text-base font-semibold">{title}</h2>{note && <p className={small}>{note}</p>}</CardHeader>
);
export const askHref = (m: string, ref?: { tindakan: string } | { baris: string }) => `/saya/komisi/tanya?${new URLSearchParams({ bulan: m, ...ref })}`;

const FIRST = 5; // treatments of one reason in view; the others are behind a press, the heading counts all
export function WaitingCard({ m, treatments, asked }: { m: string; treatments: MyTreatment[]; asked: Set<string> }) {
  const groups = waiting(treatments);
  if (groups.length === 0) return null;
  const n = groups.reduce((s, g) => s + g.rows.length, 0);
  const line = (r: (typeof groups)[number]["rows"][number]) => (
    <li key={r.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <div className="min-w-0 flex-[1_1_12rem]">
        <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{r.name}</p>
        <p className={small}>{[moment(r.at, r.timezone), r.branch, r.part === "assistant" && "Sebagai asisten", r.invoice && `Tagihan ${r.invoice}`].filter(Boolean).join(" · ")}</p>
      </div>
      {asked.has(r.id) ? <StatusBadge tone="neutral">Sudah ditanyakan</StatusBadge>
        : <Link href={askHref(m, { tindakan: r.id })} aria-label={`Tanyakan ${r.name}, ${moment(r.at, r.timezone)}`} className={ask}>Tanyakan</Link>}
    </li>
  );
  return (
    <Card role="region" aria-labelledby="belum-komisi" className="gap-0 py-0">
      <Head id="belum-komisi" title="Belum masuk komisi" note={`${n} tindakan selesai di ${month(m)} yang komisinya belum ada, dengan sebabnya.`} />
      <div className="grid min-w-0 divide-y divide-border">
        {groups.map((g) => (
          <section key={g.key} aria-label={g.title} className="grid min-w-0 gap-2 px-(--card-spacing) py-4">
            <div><h3 className="m-0 text-sm font-semibold">{`${g.title} (${g.rows.length})`}</h3><p className={small}>{g.note}</p></div>
            <ul className="m-0 grid min-w-0 list-none gap-2 p-0">{g.rows.slice(0, FIRST).map(line)}</ul>
            {g.rows.length > FIRST && <ShowMore n={g.rows.length - FIRST}><ul className="m-0 mt-2 grid min-w-0 list-none gap-2 p-0">{g.rows.slice(FIRST).map(line)}</ul></ShowMore>}
          </section>
        ))}
      </div>
    </Card>
  );
}

export function DoneCard({ m, treatments }: { m: string; treatments: MyTreatment[] }) {
  if (treatments.length === 0) return null;
  const rows = perTreatment(treatments);
  const counted = rows.reduce((s, r) => s + r.counted, 0);
  return (
    <Card role="region" aria-labelledby="tindakan-saya" className="gap-4">
      <CardHeader><h2 id="tindakan-saya" className="m-0 text-base font-semibold">Tindakan selesai</h2><p className={small}>{`${treatments.length} tindakan di ${month(m)}, ${counted} sudah masuk komisi.`}</p></CardHeader>
      <CardContent className="min-w-0">
        <TableOrRows label="Tindakan selesai" rows={rows} rowKey={(r) => r.name} columns={[
          { id: "tindakan", label: "Tindakan", cell: (r) => <span className="[overflow-wrap:anywhere]">{r.name}</span> },
          { id: "selesai", label: "Selesai", numeric: true, cell: (r) => r.done },
          { id: "belum", label: "Belum masuk", numeric: true, off: (r) => r.done === r.counted, cell: (r) => (r.done === r.counted ? "0" : r.done - r.counted) },
          { id: "komisi", label: "Komisi", numeric: true, cell: (r) => rp(r.amount) },
        ]} row={(r) => <WorkRow key={r.name} name={r.name} detail={[`${r.done} selesai`, r.done > r.counted && `${r.done - r.counted} belum masuk komisi`, `Komisi ${rp(r.amount)}`].filter(Boolean).join(" · ")} />} />
      </CardContent>
    </Card>
  );
}

const about = (q: CommissionQuestion) => (q.about ? [q.about.name ?? "Item", q.about.invoice && `Tagihan ${q.about.invoice}`, day(q.about.at)].filter(Boolean).join(" · ") : "Hal lain");
export function QuestionsCard({ m, questions }: { m: string; questions: CommissionQuestion[] }) {
  return (
    <Card id="pertanyaan" role="region" aria-labelledby="pertanyaan-komisi" className="gap-0 scroll-mt-20 py-0">
      <CardHeader className="border-b py-4 [.border-b]:pb-4">
        <h2 id="pertanyaan-komisi" className="m-0 text-base font-semibold">Pertanyaan</h2>
        <p className={small}>Tindakan yang tidak ada di daftar, atau jumlah yang terasa salah. Dijawab Keuangan atau manajer cabang.</p>
      </CardHeader>
      {questions.length > 0 && (
        <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {questions.map((q) => (
            <li key={q.id} className="grid min-w-0 gap-1 px-(--card-spacing) py-3">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium [overflow-wrap:anywhere]">{about(q)}</span>
                <StatusBadge tone={q.state === "open" ? "warning" : "success"}>{q.state === "open" ? "Menunggu jawaban" : "Dijawab"}</StatusBadge></div>
              <p className="m-0 text-sm [overflow-wrap:anywhere]">{q.body}</p>
              <p className={small}>{`Ditanyakan ${day(q.asked_at)}`}</p>
              {q.answer && <p className="m-0 border-l-2 border-border pl-3 text-sm [overflow-wrap:anywhere]">{q.answer}<span className={`${small} block`}>{`${q.answered_by}, ${day(q.answered_at!)}`}</span></p>}
            </li>
          ))}
        </ul>
      )}
      <div className="border-t px-(--card-spacing) py-3 first:border-t-0"><Link href={askHref(m)} className={ask}>Tanyakan Hal Lain</Link></div>
    </Card>
  );
}
