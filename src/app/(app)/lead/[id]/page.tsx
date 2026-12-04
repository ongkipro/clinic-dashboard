// One lead (UX-18 detail; PR-29; T-092): the contact (masked per role), the stage with its facts (appointment, visit, the paying invoice), the
// next step with its readiness ("Belum ada pembayaran untuk konversi" before converted, Scenario PR-29), Tandai Hilang, Buka Kembali,
// Penanganan, Cocokkan Pasien (POST search, PR-76), Hubungi di Pesan / Buka Pasien / Buat Janji, and the timeline. No clinical content.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList, SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WRITERS as JADWAL_WRITERS } from "../../jadwal/data";
import { loadLead } from "../data";
import { HandlingForms, MatchSearch, StageForms } from "../forms";
import { LOST, NEXT, SOURCE, STAGE, when } from "../labels";

export const metadata: Metadata = { title: "Lead — Clinic Dashboard" };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const panel = "grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const tint = "inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]";
// "+6281100007001" → "+62 811-0000-7001" (display only; the tel: link keeps the digits).
const grouped = (p: string) => {
  const m = /^\+62(\d{3})(\d{4})(\d{1,5})$/.exec(p);
  return m ? `+62 ${m[1]}-${m[2]}-${m[3]}` : p;
};
const DONE: Record<string, string> = {
  created: "Lead disimpan.", contacted: "Lead ditandai dihubungi.", booked: "Lead ditandai booking.", arrived: "Lead ditandai datang.",
  converted: "Lead ditandai bayar.", lost: "Lead ditandai hilang.", new: "Lead dibuka kembali.", assign: "Lead diambil.", unassign: "Lead dilepas.",
  route: "Lead diarahkan ke cabang.", campaign: "Kampanye lead disimpan.", match: "Lead dicocokkan dengan pasien.",
};
const BLOCKER: Record<string, string> = {
  contacted: "Belum ada janji temu untuk pasien ini. Buat janji di Jadwal lebih dulu.",
  booked: "Pasien belum check-in untuk janji ini.",
  arrived: "Belum ada pembayaran untuk konversi.",
};

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const d = await loadLead(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <ListPage as="section" title="Lead" state={{ kind: "permission", object: "lead" }} />;
  const v = d.v;
  const l = v.lead;
  const title = l.patient_name ?? l.contact_name ?? (l.consent_masked ? "Kontak tersembunyi" : "Tanpa nama");
  const ready = l.stage === "new" || (l.stage === "contacted" && !!l.next_appointment_id) || (l.stage === "booked" && !!l.next_visit_id) || (l.stage === "arrived" && !!l.next_invoice_id);
  const done = typeof sp.ok === "string" ? DONE[sp.ok] : undefined;
  const branches = d.branchId ? d.branches.filter((b) => b.id === d.branchId) : d.branches;
  const campaigns = (d.campaigns?.campaigns ?? []).filter((c) => c.active).map((c) => ({ id: c.id, name: c.name }));
  const open = l.stage !== "converted" && l.stage !== "lost";
  const unmatched = l.stage === "contacted" && !l.patient_id;
  const matching = v.can_write && open && !l.patient_id;
  return (
    <section className="grid min-w-0 gap-4">
      <Link href="/lead" className={`${tint} self-start`}>Kembali ke Lead</Link>
      <PageTitle title={title} />
      {done && <SuccessNotice message={done} />}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 min-[1100px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-start">
        <div className="grid min-w-0 content-start gap-4">
          <section aria-label="Tahap" className={panel}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <StatusBadge tone={(STAGE[l.stage] ?? STAGE.new)[1]}>{(STAGE[l.stage] ?? STAGE.new)[0]}</StatusBadge>
              {l.sla_overdue && <StatusBadge tone="danger">{`Lewat ${l.sla_minutes} menit tanpa respons`}</StatusBadge>}
            </div>
            <p className={muted}>{[SOURCE[l.source] ?? l.source, l.campaign_name, l.branch_name ?? "Belum diarahkan ke cabang"].filter(Boolean).join(" · ")}</p>
            <p className={muted}>{l.first_response_at ? `Respons pertama ${when(l.first_response_at)}${l.response_minutes != null ? ` (${l.response_minutes < 1 ? "< 1" : l.response_minutes} menit)` : ""}` : "Belum ada respons."}</p>
            {l.stage === "lost" && <p className={muted}>{`Hilang: ${LOST[l.lost_reason ?? ""] ?? "—"}${l.lost_note ? ` — ${l.lost_note}` : ""}`}</p>}
            {/* An unmatched lead cannot be booked: the step is disabled and the reason links to the match search (never offered and then refused). */}
            {v.can_write && <StageForms ctx={d.ctx} lead={l.id} stage={l.stage} next={NEXT[l.stage]} ready={ready} held={unmatched && matching}
              blocker={unmatched ? <>Cocokkan lead dengan pasien lebih dulu{matching ? <> di <a href="#cocokkan-pasien" className="font-semibold text-[var(--tint)]">Cocokkan Pasien</a></> : null}.</> : BLOCKER[l.stage] ?? null} />}
            {!v.can_write && <p className={muted}>Mode baca.</p>}
          </section>
          {matching && (
            <section id="cocokkan-pasien" aria-labelledby="cocokkan-h" className={`${panel} scroll-mt-20`}>
              <h2 id="cocokkan-h" className="m-0 text-base font-semibold text-foreground">Cocokkan Pasien</h2>
              <MatchSearch ctx={d.ctx} lead={l.id} />
            </section>
          )}
          <section aria-label="Riwayat" className={panel}>
            <h2 className="m-0 text-base font-semibold text-foreground">Riwayat</h2>
            <ol className="m-0 grid min-w-0 list-none gap-1 p-0">
              {l.events.map((e, i) => (
                <li key={i} className={muted}>{`${when(e.at)} · ${(STAGE[e.to_stage] ?? STAGE.new)[0]}${e.reason ? ` (${LOST[e.reason] ?? e.reason})` : ""}${e.actor_name ? ` · ${e.actor_name}` : ""}`}</li>
              ))}
            </ol>
          </section>
        </div>
        <aside aria-label="Kontak dan penanganan" className="grid min-w-0 content-start gap-4">
          <section className={panel}>
            <h2 className="m-0 text-base font-semibold text-foreground">Kontak</h2>
            {l.consent_masked && <p className={muted}>Identitas disembunyikan untuk peran ini.</p>}
            {l.contact_phone && <a href={`tel:${l.contact_phone}`} className={`${tint} self-start [overflow-wrap:anywhere]`}>{grouped(l.contact_phone)}</a>}
            {l.patient_mrn && <p className={muted}>{`No. RM ${l.patient_mrn}`}</p>}
            {l.conversation_id && <Link href={`/pesan/${l.conversation_id}`} className={tint}>Hubungi di Pesan</Link>}
            {l.patient_id && !l.consent_masked && v.can_write && <Link href={`/pasien/${l.patient_id}`} className={tint}>Buka Pasien</Link>}
            {/* /jadwal opens Buat Janji with the matched patient (?pasien=), or the empty form (?aksi=baru); only for the Jadwal writers
                (HYG-AUDIT-48: a BC lands on a read-only calendar). */}
            {v.can_write && JADWAL_WRITERS.includes(d.role) && <Link href={l.patient_id ? `/jadwal?pasien=${l.patient_id}` : "/jadwal?aksi=baru"} className={tint}>Buat Janji di Jadwal</Link>}
          </section>
          {v.can_write && open && (
            <section className={panel}>
              <h2 className="m-0 text-base font-semibold text-foreground">Penanganan</h2>
              <p className={muted}>{l.assignee_staff_id ? (l.assignee_staff_id === v.me ? "Ditangani Anda." : `Ditangani ${l.assignee_name ?? "staf lain"}.`) : "Belum ditugaskan."}</p>
              <HandlingForms ctx={d.ctx} lead={l.id} me={v.me} assignee={l.assignee_staff_id} branchId={l.branch_id} branches={branches} campaigns={campaigns} campaignId={l.campaign_id} />
            </section>
          )}
        </aside>
      </div>
    </section>
  );
}

export default function LeadDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Lead" /><LoadingList rows={4} label="Memuat lead" /></>}>
        <Body params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
