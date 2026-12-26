// Pertanyaan Komisi (MF-4): what staff ask about their own commission. Finance, the owner or the manager of the branch answers once; a wrong performer is corrected through
// Koreksi Pelaksana. A question holds no payment, neither of the asker nor of anyone else. No patient on this page.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { Card, CardContent, CardHeader } from "../../../../components/ui/card";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { AskedQuestion } from "../../../../modules/commission/commission";
import { WHY } from "../../saya/komisi/stand";
import { loadQuestions, PERFORMER_READERS, QUESTION_READERS, RULE_READERS } from "../data";
import { day, month, rp } from "../labels";
import { AnswerForm } from "./form";

export const metadata: Metadata = { title: "Pertanyaan Komisi" };
const TITLE = "Pertanyaan Komisi";
const HREF = "/komisi/pertanyaan";
const small = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const link = `${buttonVariants({ variant: "ghost", size: "sm" })} no-underline`;

// Where the thing asked about stands now, as the system knows it: the answer often stands here already.
function stands(q: AskedQuestion): string {
  const s = q.about?.stand;
  if (q.about?.amount !== undefined) return `Komisi tercatat ${rp(Number(q.about.amount))}`;
  if (!s) return `Komisi ${month(q.month)}`;
  return s.counted ? `Sudah masuk komisi ${month(s.month)}: ${rp(Number(s.amount))}` : (WHY[s.why] ?? WHY.other)[0];
}
const what = (q: AskedQuestion) => (q.about ? [q.about.name ?? "Item", day(q.about.at), q.about.invoice && `Tagihan ${q.about.invoice}`].filter(Boolean).join(" · ") : "Hal lain");

async function Body() {
  const d = await loadQuestions();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "pertanyaan komisi", page: HREF, roles: [...QUESTION_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Pertanyaan komisi belum bisa dimuat.", retryHref: HREF }} />;
  const { role, rows } = d.q;
  const open = rows.filter((q) => q.state === "open"), done = rows.filter((q) => q.state === "answered");
  const list = (id: string, title: string, qs: AskedQuestion[]) => (
    <Card role="region" aria-labelledby={id} className="gap-0 py-0">
      <CardHeader className="border-b py-4 [.border-b]:pb-4"><h2 id={id} className="m-0 text-base font-semibold">{`${title} (${qs.length})`}</h2></CardHeader>
      <CardContent className="p-0"><ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {qs.map((q) => (
          <li key={q.id} className="grid min-w-0 gap-2 px-(--card-spacing) py-4">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"><span className="text-sm font-semibold [overflow-wrap:anywhere]">{q.staff}</span>
              <StatusBadge tone={q.state === "open" ? "warning" : "success"}>{q.state === "open" ? "Menunggu jawaban" : "Dijawab"}</StatusBadge></div>
            <p className={`${small} max-w-none`}>{[what(q), stands(q), q.branch, `Ditanyakan ${day(q.asked_at)}`].filter(Boolean).join(" · ")}</p>
            <p className="m-0 text-sm [overflow-wrap:anywhere]">{q.body}</p>
            {q.answer && <p className="m-0 border-l-2 border-border pl-3 text-sm [overflow-wrap:anywhere]">{q.answer}<span className={`${small} block`}>{`${q.answered_by}, ${day(q.answered_at!)}`}</span></p>}
            {q.state === "open" && (
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {q.mine ? <p className={small}>Ini pertanyaan Anda sendiri, orang lain yang menjawab.</p> : role !== "auditor" && <AnswerForm ctx={d.ctx} question={q.id} staff={q.staff} />}
                {q.about?.stand && !q.about.stand.counted && q.about.stand.why === "moving" && PERFORMER_READERS.has(role) && <Link href="/komisi/pelaksana" className={link}>Koreksi Pelaksana</Link>}
                {q.about?.stand && !q.about.stand.counted && q.about.stand.why === "no_rule" && RULE_READERS.has(role) && <Link href="/komisi/aturan" className={link}>Aturan Komisi</Link>}
              </div>
            )}
          </li>
        ))}
      </ul></CardContent>
    </Card>
  );
  return (
    <ListPage as="section" title={TITLE} subtitle="Dijawab di sini, terlihat oleh yang bertanya. Pertanyaan tidak menahan pembayaran komisi."
      state={rows.length > 0 ? { kind: "rows" } : { kind: "empty", message: "Tidak ada pertanyaan. Staf bertanya dari halaman Komisi Saya." }}>
      {open.length > 0 ? list("pertanyaan-baru", "Menunggu jawaban", open) : <p role="status" className={small}>Tidak ada pertanyaan yang menunggu.</p>}
      {done.length > 0 && list("pertanyaan-lama", "Dijawab, 60 hari terakhir", done)}
    </ListPage>
  );
}

export default function PertanyaanKomisiPage() {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={4} />}><Body /></Suspense></main>;
}
