// Pesan › Balasan Cepat (VF-1, PR-28): an answer put together from the clinic's own words and the free times, to copy into the clinic's WhatsApp (works
// before a number is connected), and the list of those words. Owner, Admin Pusat, Central CS and the manager (own branch) write them; the desk uses them.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { momentAt } from "../../branch-time";
import { AnswerDraft, DraftField, QuickReplyPick, SlotFinder } from "../answer";
import { loadReplies, REPLY_READERS } from "../data";
import { sections } from "../labels";
import { QuickReplyForm } from "../quick-forms";

export const metadata: Metadata = { title: "Balasan Cepat" };
const TITLE = "Balasan Cepat";
const ABOUT = "Susun balasan dari kalimat klinik dan jam kosong, lalu salin ke WhatsApp.";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

async function Body() {
  const d = await loadReplies();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "balasan cepat", roles: [...REPLY_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Balasan cepat belum bisa dimuat.", retryHref: "/pesan/balasan" }} />;
  const l = d.d;
  const active = l.replies.filter((r) => r.active);
  const { tabs, tabsLabel, secondary } = sections(d.role, "balasan");
  const writable = l.every_branch ? d.branches : d.branches.filter((b) => d.allowed === "*" || d.allowed.includes(b.id));
  const full = l.used >= l.limit;
  return (
    <>
      <PageTitle title={TITLE} subtitle={ABOUT} tabs={tabs && { label: tabsLabel!, items: tabs }} secondary={secondary}
        actionSlot={l.can_write && !full ? <QuickReplyForm ctx={d.ctx} branches={writable} everyBranch={l.every_branch} /> : undefined} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t3/page:grid-cols-2">
        <AnswerDraft>
          <SectionCard id="susun-balasan" title="Susun Balasan" description="Untuk pasien yang menunggu di WhatsApp klinik.">
            <div className="grid min-w-0 gap-5">
              <QuickReplyPick replies={active} facts={{ name: null, branch: d.branch?.name ?? null, booking: d.facts.bookingLink }} />
              <SlotFinder ctx={d.ctx} branches={d.ctx.b ? d.branches.filter((b) => b.id === d.ctx.b) : writable} />
              <DraftField />
            </div>
          </SectionCard>
        </AnswerDraft>
        <SectionCard id="daftar-balasan" title="Kalimat klinik" description={`${l.used} dari ${l.limit} balasan terpakai.${full ? " Arsipkan satu untuk menambah." : ""}${l.replies.some((r) => r.body.includes("{")) ? " Bagian dalam kurung terisi sendiri saat balasan dipakai." : ""}`}>
          {l.replies.length === 0 ? <p className={muted}>{l.can_write ? "Belum ada balasan cepat. Tulis jawaban yang paling sering Anda ketik, misalnya alamat dan jam buka." : "Belum ada balasan cepat. CS atau manajer yang menulisnya."}</p> : (
            <ul aria-label="Balasan cepat" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
              {l.replies.map((r) => (
                <WorkRow key={r.id} name={r.title} badge={r.active ? undefined : <StatusBadge tone="locked">Diarsipkan</StatusBadge>}
                  detail={`${r.branch_name ?? "Semua cabang"} · ${r.saved_by}, ${momentAt(r.updated_at, d.tz)}`}
                  next={r.editable ? <QuickReplyForm ctx={d.ctx} branches={writable} everyBranch={l.every_branch} reply={r} /> : undefined}>
                  <p className="m-0 whitespace-pre-line text-sm [overflow-wrap:anywhere]">{r.body}</p>
                </WorkRow>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  );
}

export default function BalasanPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} subtitle={ABOUT} tabs={{ label: "", items: [], place: true }} /><LoadingList rows={4} label="Memuat balasan cepat" /></>}>
        <Body />
      </Suspense>
    </main>
  );
}
