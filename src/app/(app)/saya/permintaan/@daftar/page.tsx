// The list of Permintaan Saya, beside the open request from t4 (../layout.tsx; PR-44, PR-54, 19 §2.16): every request this person made that someone else decides, with its state and the decision.
// Open to every role: the rows are the person's own (own_requests). Deciding stays in Persetujuan and Permintaan Klinis.
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Pager, pageOf } from "../../../../../components/templates/data-table";
import { ListPage, Row, RowList } from "../../../../../components/templates/templates";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { OWN_REQUEST_LIMIT } from "../../../../../modules/approvals/own-requests";
import { loadOwn } from "../data";
import { amountOf, decidedLine, headOf, isOpen, kindUnder, STATE, when } from "../labels";

const TITLE = "Permintaan Saya";
const HREF = "/saya/permintaan";
const ALL = `${HREF}?status=semua`;
const PAGE = 25;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { status, hal } = await searchParams;
  // Without a choice the page opens on what still waits; when nothing does, on everything.
  const chosen = status === "menunggu" || status === "diputuskan" || status === "semua" ? status : undefined;
  const first = chosen ? undefined : await loadOwn("pending");
  const state = chosen === "menunggu" || (first?.kind === "ok" && first.rows.length > 0) ? ("pending" as const) : chosen === "diputuskan" ? ("decided" as const) : undefined;
  const d = first && (first.kind !== "ok" || state) ? first : await loadOwn(state);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "permintaan", page: "/saya/permintaan" }} />;
  const page = pageOf(d.rows, hal, PAGE);
  const query = chosen ? `status=${chosen}` : ""
  // a request opens beside the list as it stands
  const place = [query, page.current > 1 && `hal=${page.current}`].filter(Boolean).join("&");
  const filters = [
    { label: "Semua", href: ALL, active: !state },
    { label: "Menunggu", href: `${HREF}?status=menunggu`, active: state === "pending" },
    { label: "Diputuskan", href: `${HREF}?status=diputuskan`, active: state === "decided" },
  ];
  const list = d.rows.length > 0 ? { kind: "rows" as const }
    : state === "pending" ? { kind: "filtered-empty" as const, message: "Tidak ada permintaan Anda yang menunggu keputusan.", clearHref: ALL }
    : state === "decided" ? { kind: "filtered-empty" as const, message: "Belum ada permintaan Anda yang diputuskan.", clearHref: ALL }
    : { kind: "empty" as const, message: "Anda belum mengajukan permintaan. Yang perlu disetujui orang lain, misalnya refund uang atau penyesuaian stok, tampil di sini setelah diajukan." };
  return (
    <ListPage noun="permintaan" pane as="section" title={TITLE} subtitle="Yang Anda minta dan diputuskan orang lain, dengan hasilnya." sort={filters} sortLabel="Status" state={list}>
      {d.more && <p role="status" className="m-0 text-sm text-muted-foreground">{`Menampilkan ${OWN_REQUEST_LIMIT} permintaan terbaru.`}</p>}
      <RowList label="Permintaan Saya">
        {page.rows.map((r) => (
          <Row
            key={r.id}
            href={`${HREF}/${r.id}${place && `?${place}`}`}
            title={headOf(r)}
            subtitle={[kindUnder(r), amountOf(r), r.branchName, isOpen(r) ? `Diajukan ${when(r.requestedAt)}` : decidedLine(r)].filter(Boolean).join(" · ")}
            badge={<StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge>}
          >
            {!isOpen(r) && r.state !== "approved" && r.decisionReason && <p className="m-0 beside:hidden text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.decisionReason}</p>}
          </Row>
        ))}
      </RowList>
      <Pager text={page.text} pages={{ current: page.current, count: page.count, href: (n) => `${HREF}?${[query, `hal=${n}`].filter(Boolean).join("&")}` }} />
    </ListPage>
  );
}

export default function DaftarPermintaanSaya({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Suspense fallback={<ListPage pane as="section" title={TITLE} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
