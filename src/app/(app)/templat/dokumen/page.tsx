// Templat Dokumen (UX-54, 17:182, SET-32; T-058): the templates of the kinds the role makes, by kind (Struk · Surat; the facility head
// letters), with the last change, whether it was used and whether it is still a draft. Consent and legal templates do nothing (N12): their
// tab shows only while the clinic has one, to read and retire it. Owner, admin pusat, facility head.
import type { Metadata } from "next";
import { ClipboardList, Plus } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { DataColumn } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { LinkCards, TableOrRows } from "../../../../components/templates/rows";
import { ListPage, Row } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { mayOpen } from "../../../../lib/may-open";
import type { TemplateKind, TemplateRow } from "../../../../modules/documents/documents";
import { loadTemplates } from "../data";
import { KIND_LABEL, KIND_PURPOSE, kindsFor, LETTER_TYPE_LABEL, OFFERED, when } from "../labels";

export const metadata: Metadata = { title: "Templat Dokumen" };

type Listed = TemplateRow & { draft: boolean };
const status = (t: Listed) => (t.draft ? <StatusBadge tone="draft">Draf</StatusBadge>
  : <StatusBadge tone={t.state === "active" ? "success" : "locked"}>{t.state === "active" ? "Aktif" : "Pensiun"}</StatusBadge>);
const use = (t: TemplateRow) => (t.used ? "Sudah dipakai" : "Belum dipakai");
const COLUMNS: [DataColumn<Listed>, ...DataColumn<Listed>[]] = [
  { id: "nama", label: "Nama templat", fill: true, cell: (t) => <ItemCell name={t.name} href={`/templat/dokumen/${t.id}`} /> },
  { id: "jenis", label: "Jenis surat", cell: (t) => (t.letter_type ? LETTER_TYPE_LABEL[t.letter_type] : "") },
  { id: "diubah", label: "Terakhir diubah", cell: (t) => (t.updated_at ? when(t.updated_at) : "Belum ada isi") },
  { id: "pakai", label: "Pemakaian", cell: use },
  { id: "status", label: "Status", cell: status },
];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadTemplates(null);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind !== "ok") return <ListPage as="section" title="Templat Dokumen" state={{ kind: "permission", object: "templat dokumen", page: "/pengaturan/dokumen", role: d.kind === "forbidden" ? d.role : undefined }} />;
  const kinds = [...kindsFor(d.role), ...Object.keys(KIND_LABEL).filter((k) => !OFFERED.has(k) && d.templates.some((t) => t.kind === k))];
  const kind = typeof q.jenis === "string" && kinds.includes(q.jenis) ? q.jenis : kinds[0];
  const rows: Listed[] = d.templates.filter((t) => t.kind === (kind as TemplateKind)).map((t) => ({ ...t, draft: d.drafts.has(t.id) }));
  const [line, ...more] = KIND_PURPOSE[kind].split(/(?<=\.) /); // the head keeps one line; the rest stands over the list
  return (
    <>
    <ListPage as="section" title="Templat Dokumen" back={{ label: "Pengaturan Dokumen", href: "/pengaturan/dokumen" }} subtitle={line} toolbar={more.length > 0 && kind !== "letter" && <p className="m-0 max-w-[70ch] text-sm text-muted-foreground">{more.join(" ")}</p>}
      primaryAction={OFFERED.has(kind) ? { label: "Buat Templat", href: `/templat/dokumen/baru?jenis=${kind}`, icon: <Plus /> } : undefined}
      filters={kinds.length < 2 ? undefined : kinds.map((k) => ({ label: KIND_LABEL[k], href: `/templat/dokumen?jenis=${k}`, active: k === kind }))}
      // "Buat Templat" stays the one tinted action in the header; the empty state does not repeat it.
      state={rows.length === 0 ? { kind: "empty", message: `Belum ada templat ${KIND_LABEL[kind].toLowerCase()}. Teks awal tersedia di Buat Templat.` } : { kind: "rows" }}>
      <TableOrRows label={`Templat ${KIND_LABEL[kind]}`} columns={COLUMNS.filter((c) => c.id !== "jenis" || kind === "letter") as typeof COLUMNS} rows={rows} rowKey={(t) => t.id}
        row={(t) => (
          <Row key={t.id} href={`/templat/dokumen/${t.id}`} title={t.name} badge={status(t)}
            subtitle={[t.letter_type && LETTER_TYPE_LABEL[t.letter_type], t.updated_at && `diubah ${when(t.updated_at)}`, use(t).toLowerCase()].filter(Boolean).join(" · ")} />
        )} />
    </ListPage>
    {/* Where the text of the consent sheet is written, for whoever looks for it here. */}
    {mayOpen(d.role, "/layanan") && (
      <LinkCards label="Teks di halaman lain" items={[{ href: "/layanan", title: "Persetujuan tindakan", note: "Penjelasannya ditulis pada tiap layanan di Master Layanan.", icon: <ClipboardList /> }]} />
    )}
    </>
  );
}

export default function TemplatDokumenPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
