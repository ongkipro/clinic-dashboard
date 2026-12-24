// The list of Permintaan Saya, beside the open request from t4 (../layout.tsx; PR-44, PR-54, 19 §2.16): every request this person made that someone else decides, with its state and the decision.
// Open to every role: the rows are the person's own (own_requests). Deciding stays in Persetujuan and Permintaan Klinis.
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, Row, RowList } from "../../../../../components/templates/templates";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { OWN_REQUEST_LIMIT } from "../../../../../modules/approvals/own-requests";
import { loadOwn } from "../data";
import { aboutOf, amountOf, isOpen, outcomeOf, STATE, titleOf, when } from "../labels";

const TITLE = "Permintaan Saya";
const HREF = "/saya/permintaan";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { status } = await searchParams;
  const state = status === "menunggu" ? ("pending" as const) : status === "diputuskan" ? ("decided" as const) : undefined;
  const d = await loadOwn(state);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "permintaan", page: "/saya/permintaan" }} />;
  const filters = [
    { label: "Semua", href: HREF, active: !state },
    { label: "Menunggu", href: `${HREF}?status=menunggu`, active: state === "pending" },
    { label: "Diputuskan", href: `${HREF}?status=diputuskan`, active: state === "decided" },
  ];
  const list = d.rows.length > 0 ? { kind: "rows" as const }
    : state === "pending" ? { kind: "filtered-empty" as const, message: "Tidak ada permintaan Anda yang menunggu keputusan.", clearHref: HREF }
    : state === "decided" ? { kind: "filtered-empty" as const, message: "Belum ada permintaan Anda yang diputuskan.", clearHref: HREF }
    : { kind: "empty" as const, message: "Anda belum mengajukan permintaan. Yang perlu disetujui orang lain, misalnya refund uang atau penyesuaian stok, tampil di sini setelah diajukan." };
  return (
    <ListPage pane as="section" title={TITLE} subtitle="Yang Anda minta dan diputuskan orang lain, dengan hasilnya." sort={filters} sortLabel="Status" state={list}>
      {d.more && <p role="status" className="m-0 text-sm text-muted-foreground">{`Menampilkan ${OWN_REQUEST_LIMIT} permintaan terbaru.`}</p>}
      <RowList label="Permintaan Saya">
        {d.rows.map((r) => (
          <Row
            key={r.id}
            href={`${HREF}/${r.id}`}
            title={titleOf(r)}
            subtitle={[aboutOf(r), amountOf(r), r.branchName, `Diajukan ${when(r.requestedAt)}`].filter(Boolean).join(" · ")}
            badge={<StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge>}
          >
            {!isOpen(r) && (
              <p className="m-0 in-data-[pane=list]:@t4/page:hidden text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.decisionReason ? `${outcomeOf(r)} · ${r.decisionReason}` : outcomeOf(r)}</p>
            )}
          </Row>
        ))}
      </RowList>
    </ListPage>
  );
}

export default function DaftarPermintaanSaya({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Suspense fallback={<ListPage pane as="section" title={TITLE} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
