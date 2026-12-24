// One template (UX-54, 17:182; T-058): the current version's editor (Simpan Versi), its preview from sample data
// (Pratinjau; vendor fields still placeholders marked "contoh, belum diisi"), the version history, and Pensiunkan.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FormColumns, FormSection } from "../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { isDraftText } from "../../../../../lib/draft-text";
import { loadTemplate } from "../../data";
import { RetireForm, TemplateForm } from "../../forms";
import { KIND_LABEL, KIND_PURPOSE, LETTER_TYPE_LABEL, OFFERED, PAPER_LABEL, when } from "../../labels";

export const metadata: Metadata = { title: "Templat Dokumen" };

const muted = "m-0 text-xs text-muted-foreground";

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadTemplate(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || d.kind === "no-branch")
    return <PermissionState title="Templat Dokumen" object="templat dokumen" page="/pengaturan/dokumen" role={d.kind === "forbidden" ? d.role : undefined} />;
  if (d.kind === "not-found") notFound();
  const t = d.template;
  const cur = t.versions[0];
  const open = t.writable && t.state === "active";
  const editable = open && OFFERED.has(t.kind); // consent and legal templates are used nowhere (N12): read and retire only
  const draft = t.kind === "letter" && t.state === "active" && !!cur && isDraftText(cur.body);
  const preview = cur && (
    <FormSection stacked title={`Pratinjau versi ${cur.version}`} description="Diisi dengan data contoh, bukan data pasien.">
      <pre className="m-0 min-w-0 whitespace-pre-wrap rounded-md border border-border bg-background p-3 font-sans text-sm [overflow-wrap:anywhere]">{cur.preview}</pre>
    </FormSection>
  );
  const history = (
    <FormSection stacked title="Riwayat versi">
      <ol className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {t.versions.map((v) => (
          <li key={v.id} className="grid min-w-0 content-start gap-0.5 py-3 first:pt-0 last:pb-0">
            <span className="text-sm font-medium [overflow-wrap:anywhere]">{`Versi ${v.version} · ${v.state === "active" ? "berlaku sekarang" : "lama"}${v.used ? " · sudah dipakai" : ""}`}</span>
            <span className={muted}>{`${when(v.created_at)} · ${v.created_by_name} · ${PAPER_LABEL[v.paper]}`}</span>
          </li>
        ))}
      </ol>
    </FormSection>
  );
  return (
    <>
      <PageTitle
        title={t.name}
        back={{ label: "Templat Dokumen", href: `/templat/dokumen?jenis=${t.kind}` }}
        status={draft ? { tone: "draft", label: "Draf, belum diperiksa" } : t.state === "active" ? { tone: "success", label: "Aktif" } : { tone: "locked", label: "Pensiun" }}
        subtitle={`${KIND_LABEL[t.kind]}${t.letter_type ? ` · ${LETTER_TYPE_LABEL[t.letter_type]}` : ""}${OFFERED.has(t.kind) ? "" : `. ${KIND_PURPOSE[t.kind]}`}`}
      />
      {editable ? (
        <FormColumns side={<>{preview}{history}<RetireForm ctx={d.ctx} template={t.id} active /></>}>
          <TemplateForm ctx={d.ctx} template={t.id} kinds={[t.kind]} body={cur?.body ?? ""} paper={cur?.paper ?? "a4"} kind={t.kind} fields={t} used={!!cur?.used} shown={cur?.id} />
        </FormColumns>
      ) : (
        <FormColumns side={<>{history}{t.writable && <RetireForm ctx={d.ctx} template={t.id} active={open} />}</>}>{preview}</FormColumns>
      )}
    </>
  );
}

export default function TemplatDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
