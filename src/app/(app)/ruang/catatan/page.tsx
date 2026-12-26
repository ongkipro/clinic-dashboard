// Catatan yang Menunggu Tanda Tangan (CF-10): the reader's own unsigned notes in full, a tick per note, one code. Nothing is ticked beforehand; a note without a text or
// with a missing product is shown and opened on its visit instead.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { withTenantContext } from "../../../../db/rls/context";
import { ListPage } from "../../../../components/templates/templates";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { notesWaiting, type WaitingNote } from "../../../../modules/treatment/room-time";
import { NoBranch } from "../no-branch";
import { READERS } from "../labels";
import { RecordView } from "../record-view";
import { hasAuthenticator } from "../step-up";
import { SignMany } from "./sign-many";

export const metadata: Metadata = { title: "Tanda Tangan Catatan" };
const HEAD = { title: "Tanda Tangan Catatan", subtitle: "Baca setiap catatan, centang yang sudah benar, lalu tanda tangani dengan satu kode.", back: { label: "Ruang Tindakan", href: "/ruang" } };
const readOnly = (n: WaitingNote) => ({ ...n, asked: false, notes: n.note ? [{ version: 1, kind: "original" as const, body: n.note.body, details_text: n.note.details_text, reason: null, written_by: n.note.written_by, written_at: n.note.written_at }] : [] });

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "ruang tindakan", page: "/ruang", role: c?.actingRole }} />;
  if (!c.activeBranchId) return <NoBranch title={HEAD.title} />;
  const [list, factor] = [await withTenantContext(await appPool(), c, (db) => notesWaiting(db)), await hasAuthenticator()];
  return (
    <ListPage as="section" {...HEAD} subtitle={factor ? HEAD.subtitle : "Baca catatan Anda di sini. Menandatanganinya memakai kode autentikator."} state={list.length === 0 ? { kind: "empty", message: "Tidak ada catatan yang menunggu tanda tangan Anda.", action: "Buka Ruang Tindakan", actionHref: "/ruang" } : { kind: "rows" }}>
      <SignMany ctx={renderedContext(c)} factor={factor} notes={list.map((n) => ({
        execution: n.execution_id, visit: n.visit_id, name: `${n.patient_name}, ${n.name}`, mrn: n.patient_mrn, seen: n.note?.written_at ?? null, points: n.points_version, missing: n.product_missing,
        view: <RecordView r={readOnly(n) as never} />,
      }))} />
    </ListPage>
  );
}
export default function CatatanPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" {...HEAD} state={{ kind: "loading" }} />}><Body /></Suspense>
    </main>
  );
}
