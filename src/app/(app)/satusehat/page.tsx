// SATUSEHAT (UX-23, 17:62 / :174, 19:222, 07:63; T-102 increment 3): per branch, the queue and the resources sent, confirmed or rejected
// (codes only), the identity queue, the reporting room, the practitioner IHS numbers (entered by hand or found once by NIK — TD-31,
// increment 4), the ICD-9 CM map and the branch
// credentials (the secret is never shown). The database projects per role: owner, manager, facility head, records officer see the monitor;
// Admin Pusat sees counts and credentials; a doctor sees only his own signed visits. A rejected item opens the record for the facility head
// only (the clinical role here). While sending is off (lib/sending.ts) the page is one sentence with the preparation closed under it. States: loading, empty, error, success (?ok=), blocked ("Kredensial cabang belum aktif"), permission.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { KpiCard, KpiGrid } from "../../../components/dashboard/kpi-card";
import { BranchSelect } from "../../../components/shell/branch-select";
import { DataTable } from "../../../components/templates/data-table";
import { FormSection } from "../../../components/templates/form-page";
import { ItemCell, PersonCell } from "../../../components/templates/person";
import { WorkRow } from "../../../components/templates/rows";
import { ListPage, RowList } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { NotActive } from "../../../components/ui/not-active";
import { BlockedState, LoadingList, SuccessNotice } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { satusehatSending } from "../../../lib/sending";
import type { PageException } from "../../../modules/integrations/satusehat/satusehat";
import { loadSatusehat, type SatusehatData } from "./data";
import { CodeMapForm, CredentialForm, IdentityForm, LookupForm, PractitionersForm, ResendForm, RevokeForm, RoomsForm } from "./forms";
import { type LookupState, NikLookupStatus } from "./nik-lookup";
import { counter, explain, LINK, OUTBOX, reason, resendable, TONE, TYPE, visitName, when } from "./labels";

export const metadata: Metadata = { title: "SATUSEHAT" };
const TITLE = "SATUSEHAT";
const SUBTITLE = "Status kirim data kunjungan ke Kementerian Kesehatan, per cabang.";
// Rows with a hairline between them: no box inside the card.
const rows = "m-0 grid min-w-0 list-none divide-y divide-border p-0";
const row = "grid min-w-0 gap-2 py-3 first:pt-0 last:pb-0";
const muted = "m-0 max-w-[80ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
const small = (variant: "outline" | "ghost") => cn(buttonVariants({ variant, size: "sm" }), "no-underline");
type SP = Record<string, string | string[] | undefined>;
const DONE: Record<string, string> = {
  "dikirim-ulang": "Data masuk antrean kirim lagi.", identitas: "Identitas pasien disimpan.", "tidak-terselesaikan": "Identitas ditandai tidak dapat diselesaikan.",
  ruang: "Ruang periksa disimpan.", nakes: "Nomor IHS tenaga kesehatan disimpan.", peta: "Kode ICD-9 CM disimpan.", kredensial: "Kredensial cabang disimpan.",
  dicabut: "Kredensial cabang dicabut.", "cari-nakes": "Pencarian nomor IHS lewat NIK dikirim. NIK tidak disimpan setelah pencarian selesai.",
};
// held for a reason fixed in a section below (the room or the identity): that fix re-queues the visit itself, so Kirim Ulang is not offered
const FIXED_BELOW: Record<string, [string, string]> = { // [for the roles that fix it here, for the others]
  no_room: ["Pilih ruang periksa di bagian Ruang Periksa Belum Dipilih.", "Ruang periksa dipilih oleh petugas rekam medis atau penanggung jawab klinik."],
  identity_review: ["Tinjau identitas pasien di bagian Identitas Perlu Ditinjau.", "Identitas pasien ditinjau oleh petugas rekam medis atau penanggung jawab klinik."],
};
// One card per visit: Kirim Ulang works on the whole visit, so data rejected together share one form.
function byVisit(list: PageException[]) {
  const m = new Map<string, PageException[]>();
  for (const e of list) m.set(e.visit_id, [...(m.get(e.visit_id) ?? []), e]);
  return [...m.values()];
}

// The facility head reads the patient and the time under the name; every other role the time only.
const Visit = ({ v }: { v: { patient_name?: string | null; visit_at?: string | null } }) =>
  v.patient_name ? <PersonCell name={v.patient_name} detail={v.visit_at ? when(v.visit_at) : undefined} /> : <span className="text-sm font-medium [overflow-wrap:anywhere]">{visitName(v)}</span>;

// "Putri Handayani (Perawat)": the kind goes under the name, as on every list of people.
const KIND = /\(([^)]+)\)$/;

const sentence = (t: string) => (t ? `${t[0].toUpperCase()}${t.slice(1)}.` : "");

// The latest NIK lookup of a staff member (TD-31): a leased row shows as pending; the status never carries the NIK or an IHS id.
function lookupOf(d: SatusehatData, staff: string) {
  const r = d.lookups?.find((x) => x.staff_id === staff);
  return r ? { state: (r.state === "leased" ? "pending" : r.state) as LookupState, requestedAt: r.requested_at } : null;
}

function Counts({ d }: { d: SatusehatData }) {
  const c = d.page.counts;
  if (!c) return null;
  // The database names only the states that occur; Antre, Selesai and Diterima are always shown, so a zero is said.
  const none = Object.keys(c.outbox).length + Object.keys(c.links).length === 0;
  // "Antre" stands for a visit and for a piece of data: the label itself says which.
  const of = (what: string, k: string) => `${what} ${k.charAt(0).toLowerCase()}${k.slice(1)}`;
  const counts = [...Object.entries({ queued: 0, done: 0, ...c.outbox }).map(([k, n]) => ({ id: `kunjungan-${k}`, label: of("Kunjungan", counter(k, OUTBOX)), n })),
    ...Object.entries({ confirmed: 0, ...c.links }).map(([k, n]) => ({ id: `data-${k}`, label: of("Data", counter(k, LINK)), n }))];
  return (
    <section aria-labelledby="ringkasan" className="grid min-w-0 gap-3">
      <h2 id="ringkasan" className="m-0 text-base font-semibold text-foreground">Ringkasan</h2>
      {none ? <p className={muted}>Belum ada data yang dikirim dari cabang ini.</p> : (
        <div className="@container min-w-0">
          <KpiGrid label="Ringkasan" cols={counts.length % 3 === 0 ? 3 : 4}>
            {counts.map((r) => <KpiCard key={r.id} id={r.id} label={r.label} value={String(r.n)} />)}
          </KpiGrid>
        </div>
      )}
    </section>
  );
}

async function Content({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const r = await loadSatusehat(typeof sp.cabang === "string" ? sp.cabang : undefined);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "SATUSEHAT", page: "/satusehat", role: r.role }} />;
  if (r.kind === "empty") return <ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "empty", message: "Belum ada cabang." }} />;
  const d = r.d;
  const p = d.page;
  const base = { ctx: d.ctx, cabang: d.branchId };
  const done = typeof sp.ok === "string" && Object.hasOwn(DONE, sp.ok) ? DONE[sp.ok] : undefined;
  const sending = satusehatSending();
  const canCredentials = d.credentials !== null;
  const active = d.credentials?.find((c) => c.revoked_at === null && c.environment === p.environment);
  const canResend = ["owner", "manager", "facility_head", "records_officer"].includes(p.role);
  const canResolve = p.role === "facility_head" || p.role === "records_officer";
  const canMap = p.role === "owner" || p.role === "facility_head";
  // Visits held only because the branch has no active credentials (a count every role but the doctor reads). Kirim Ulang is named only while one waits
  // for it, and by its own roles: Admin Pusat fills the credentials but cannot resend.
  const heldN = p.counts?.outbox["held:credentials_missing"] ?? 0;
  const blocked = [canCredentials ? "Isi kredensial dari portal SATUSEHAT di bawah." : "Minta Owner atau Admin Pusat mengisinya dari portal SATUSEHAT.",
    heldN === 0 ? "Data kunjungan belum bisa dikirim sebelum kredensial aktif." : `Saat ini ${heldN} kunjungan ditahan. Setelah kredensial disimpan, ${canResend ? "pilih" : "minta Owner atau Manajer memilih"} Kirim Ulang pada kunjungan yang ditahan.`].join(" ");
  const credentials = canCredentials && (
    <FormSection title="Kredensial Cabang" stacked description={active ? undefined : "Belum ada kredensial aktif untuk cabang ini."}>
      {active && (
        <div className="grid min-w-0 gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-sm font-medium [overflow-wrap:anywhere]">{`Organisasi ${active.organization_id}`}</span>
            <StatusBadge tone="success">Aktif</StatusBadge>
          </div>
          <p className={muted}>{`Client ID ${active.client_id} · disimpan ${when(active.created_at)}. Client secret tidak ditampilkan.`}</p>
          <Disclosure summary="Cabut kredensial" tone="danger"><RevokeForm {...base} credential={active.id} /></Disclosure>
          <Disclosure key={active.id} summary="Ganti kredensial"><CredentialForm {...base} environment={p.environment} /></Disclosure>
        </div>
      )}
      {!active && <CredentialForm {...base} environment={p.environment} />}
    </FormSection>
  );
  const doctorOff = !sending && p.role === "doctor";
  const body = (
    <>
      {!p.credential_active && (
        <div id="belum-aktif" className="min-w-0">
          <BlockedState reason="Kredensial cabang belum aktif" unblock={blocked} />
        </div>
      )}
      {/* The first job while nothing is active, so right under the notice; afterwards at the end of the page. */}
      {!active && credentials}

      {p.role !== "doctor" && <Counts d={d} />}

      {p.mine && (
        <FormSection title="Kunjungan Saya" stacked>
          {p.mine.length === 0 ? <p className={muted}>Belum ada rekam medis Anda yang ditandatangani di cabang ini.</p> : (
            <RowList label="Kunjungan saya">
              {p.mine.map((m) => (
                <WorkRow key={m.visit_id} person name={m.patient_name} href={`/pasien/${m.patient_id}`} detail={`${when(m.signed_at)} · ${m.state ? counter(m.state, OUTBOX) : "Belum masuk antrean"}`}>
                  {m.links.length > 0 && (
                    <ul className="m-0 flex min-w-0 list-none flex-wrap gap-2 p-0" aria-label="Data terkirim">
                      {m.links.map((l, i) => <li key={`${l.type}${i}`} className="min-w-0"><StatusBadge tone={TONE[l.status] ?? "neutral"}>{`${TYPE[l.type] ?? l.type}: ${LINK[l.status] ?? l.status}${l.error_code ? ` (kode ${l.error_code})` : ""}`}</StatusBadge></li>)}
                    </ul>
                  )}
                </WorkRow>
              ))}
            </RowList>
          )}
        </FormSection>
      )}

      {/* From t5 the long table of codes stands beside the shorter cards; a role without it gets those over the whole width. */}
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", p.services && "@t5/page:grid-cols-2")}>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          {/* Two cards beside each other where both fit; a role with one of them gets it over the whole width. */}
          <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,28rem),1fr))] gap-4 empty:hidden">
            {p.exceptions && (
              <FormSection title="Perlu Ditangani" description={p.exceptions.length + (p.held_items?.length ?? 0) === 0 ? "Data yang ditolak SATUSEHAT atau ditahan." : `${p.exceptions.length} data ditolak atau perlu ditangani, ${p.held_items?.length ?? 0} kunjungan ditahan.`} stacked>
                {p.exceptions.length === 0 ? <p className="m-0 text-sm">{p.held_items?.length ? "Tidak ada data yang ditolak." : "Tidak ada data yang ditolak atau ditahan."}</p> : (
                  <ul className={rows} aria-label="Data yang perlu ditangani">
                    {byVisit(p.exceptions).map((list) => {
                      const v = list[0];
                      return (
                        <li key={v.visit_id} className={row}>
                          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
                            <h3 className="m-0 min-w-0"><Visit v={v} /></h3>
                            {v.patient_id && (
                              <span className="flex min-w-0 flex-wrap gap-2">
                                <Link href={`/pemeriksaan/${v.visit_id}`} className={small("outline")}>Buka Kunjungan</Link>
                                <Link href={`/pasien/${v.patient_id}`} prefetch={false} className={small("ghost")}>Buka Profil Pasien</Link>
                              </span>
                            )}
                          </div>
                          {list.map((e) => {
                            const why = e.reason === "http_4xx" ? explain(e.error_code, e.error_path) : null;
                            return (
                              <div key={`${e.type}${e.attempt_id ?? ""}${e.reason}`} data-item={e.type} className="grid min-w-0 gap-0.5">
                                <p className="m-0 flex min-w-0 flex-wrap items-center gap-2 text-sm">{TYPE[e.type] ?? e.type}<StatusBadge tone={TONE[e.status] ?? "neutral"}>{LINK[e.status] ?? e.status}</StatusBadge></p>
                                <p className={muted}>{why ? [why.part && `${why.part}: `, why.cause].filter(Boolean).join("") : sentence(reason(e.reason))}</p>
                                {/* the provider's code for the roles without the answer page (17: codes only); the facility head has it there */}
                                <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{[when(e.at), !e.patient_id && e.error_code && `Kode SATUSEHAT: ${[e.error_code, e.error_path].filter(Boolean).join(", ")}`].filter(Boolean).join(" · ")}</p>
                                {e.patient_id && e.attempt_id && e.error_code && <Link href={`/satusehat/galat/${e.attempt_id}`} prefetch={false} className="inline-flex min-h-[var(--target)] items-center justify-self-start text-sm font-medium text-primary no-underline hover:underline">Lihat Jawaban SATUSEHAT</Link>}
                                {e.status === "exception" && !resendable(e.status, e.reason) && (
                                  <p className={muted}>Tidak bisa dikirim ulang dari sini. Periksa data ini di portal SATUSEHAT bersama penanggung jawab klinik.</p>
                                )}
                                {e.status === "held" && e.reason === "source_removed" && <p className={muted}>Data ini belum pernah terkirim. Tidak ada yang perlu dilakukan.</p>}
                                {e.status === "withdrawal_pending" && <p className={muted}>Data sumber sudah dihapus. Tarik data ini sendiri di portal SATUSEHAT.</p>}
                              </div>
                            );
                          })}
                          {canResend && list.some((e) => resendable(e.status, e.reason)) && <ResendForm {...base} visit={v.visit_id} label={visitName(v)} />}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {p.held_items && p.held_items.length > 0 && (
                  <>
                    <h3 className="m-0 border-t border-border pt-4 text-sm font-semibold">Kunjungan Ditahan</h3>
                    <ul className={rows} aria-label="Kunjungan ditahan">
                      {p.held_items.map((h) => (
                        <li key={h.visit_id} className={row}>
                          <Visit v={h} />
                          <p className={muted}>{`${sentence(reason(h.reason))} Ditahan sejak ${when(h.since)}.`}</p>
                          {Object.hasOwn(FIXED_BELOW, h.reason) ? <p className={muted}>{FIXED_BELOW[h.reason][canResolve ? 0 : 1]}</p>
                            : canResend && (h.reason === "credentials_missing" && !p.credential_active
                              ? <p className={muted}>Kirim Ulang tersedia setelah kredensial cabang aktif.</p>
                              : <ResendForm {...base} visit={h.visit_id} label={visitName(h)} />)}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </FormSection>
            )}

            {p.identity_queue && (
              <FormSection title="Identitas Perlu Ditinjau" stacked
                description={`${p.identity_queue.length ? `${p.identity_queue.length} pasien. ` : ""}Pasien tetap dilayani. Datanya dikirim setelah nomor IHS ditemukan.${canResolve ? "" : " Peninjauan dilakukan petugas rekam medis atau penanggung jawab klinik."}`}>
                {p.identity_queue.length === 0 ? <p className="m-0 text-sm">Tidak ada identitas yang perlu ditinjau.</p> : (
                  <RowList label="Identitas perlu ditinjau">
                    {p.identity_queue.map((i) => (
                      // the key: a stored decision closes its sheet
                      <WorkRow key={`${i.patient_id}${i.state}${i.reason}`} person name={i.name} detail={[i.mrn, reason(i.reason)].filter(Boolean).join(" · ")}
                        badge={<StatusBadge tone={i.state === "unresolvable" ? "blocked" : "warning"}>{i.state === "unresolvable" ? "Tidak dapat diselesaikan" : "Perlu ditinjau"}</StatusBadge>}
                        next={canResolve && <IdentityForm {...base} patient={i.patient_id} name={i.name} />} />
                    ))}
                  </RowList>
                )}
              </FormSection>
            )}
          </div>
          {p.no_room && p.no_room.length > 0 && (
            <FormSection title="Ruang Periksa Belum Dipilih" description={`${p.no_room.length} kunjungan. ${sending && p.credential_active ? "Dikirim setelah ruang periksanya disimpan." : "Datanya dikirim setelah SATUSEHAT aktif."} Ruang yang sudah terisi diambil dari kunjungannya; periksa, lalu simpan sekali untuk semua.${p.role === "facility_head" ? "" : " Nama pasiennya hanya terlihat oleh Penanggung Jawab Klinik; bila ragu, minta ia yang memilih."}`} stacked>
              {(p.rooms?.length ?? 0) > 0
                ? <RoomsForm key={p.no_room.map((v) => v.visit_id).join()} {...base} rooms={p.rooms ?? []} visits={p.no_room.map((v) => ({ id: v.visit_id, label: visitName({ ...v, visit_at: v.signed_at }), room: v.room_id ?? null }))} />
                : <p className={muted}>Cabang ini belum punya ruang aktif.</p>}
            </FormSection>
          )}
          {p.practitioners && (
            <FormSection title="Nomor IHS Tenaga Kesehatan" stacked
              description={!sending
                ? "Isi nomor IHS dari portal SATUSEHAT. Pencarian lewat NIK tersedia setelah kirim data ke SATUSEHAT aktif."
                : p.credential_active
                ? "Isi nomor IHS dari portal SATUSEHAT, atau cari sekali lewat NIK tenaga kesehatan. NIK hanya dipakai untuk satu pencarian (paling lama 15 menit), lalu dihapus."
                : "Isi nomor IHS dari portal SATUSEHAT. Pencarian lewat NIK tersedia setelah kredensial cabang aktif."}
              // the key: a saved number starts the form afresh and closes its sheet (the page keeps its state over ?ok=)
              action={p.practitioners.length > 0 && <PractitionersForm key={p.practitioners.map((x) => x.ihs ?? "").join()} {...base} staff={p.practitioners} />}>
              {p.practitioners.length === 0 ? <p className="m-0 text-sm">Belum ada tenaga kesehatan di cabang ini.</p> : (
                <DataTable caption="Tenaga kesehatan" from="32em" rows={p.practitioners} rowKey={(s) => s.staff_id} columns={[
                  { id: "nama", label: "Nama", cell: (s) => { const kind = KIND.exec(s.name)?.[1]; return <PersonCell name={s.name} role={kind} detail={kind} />; } },
                  { id: "ihs", label: "Nomor IHS", cell: (s) => (
                    <span className="grid min-w-0 justify-items-end gap-1 @min-[32em]:justify-items-start">
                      <StatusBadge tone={s.ihs ? "success" : "warning"}>{s.ihs ? `IHS ${s.ihs}` : "Belum diisi"}</StatusBadge>
                      <NikLookupStatus status={lookupOf(d, s.staff_id)} sending={sending} />
                      {sending && p.credential_active && <Disclosure summary="Cari lewat NIK"><LookupForm {...base} staff={s.staff_id} name={s.name} /></Disclosure>}
                    </span>
                  ) },
                ]} />
              )}
            </FormSection>
          )}
        </div>
          {p.services && (
            <FormSection title="Kode Tindakan ICD-9 CM" stacked
              description={`Kode berlaku untuk kunjungan berikutnya. Data yang sudah terkirim tidak dikirim ulang.${canMap ? "" : " Kode diisi Owner atau penanggung jawab klinik."}`}>
              {p.services.length === 0 ? <p className="m-0 text-sm">Belum ada layanan di katalog.</p> : (
                <DataTable caption="Layanan" from="32em" rows={p.services} rowKey={(s) => s.item_id} columns={[
                  { id: "nama", label: "Layanan", cell: (s) => <ItemCell name={s.name ?? s.code} code={s.name ? s.code : undefined} /> },
                  { id: "kode", label: "Kode ICD-9 CM", cell: (s) => (
                    <span className="grid min-w-0 justify-items-end gap-1 @min-[32em]:justify-items-start">
                      <StatusBadge tone={s.map ? (s.map.validated ? "success" : "neutral") : "warning"}>{s.map ? (s.map.validated ? s.map.code : `${s.map.code} · belum divalidasi`) : "Belum ada kode"}</StatusBadge>
                      {s.map && <span className="text-xs text-muted-foreground">{s.map.display}</span>}
                    </span>
                  ) },
                  ...(canMap ? [{ id: "aksi", label: "Aksi", cell: (s: NonNullable<typeof p.services>[number]) =>
                    <CodeMapForm key={`${s.map?.code}${s.map?.display}`} {...base} item={s.item_id} name={s.name ?? s.code} map={s.map} /> }] : []),
                ]} />
              )}
            </FormSection>
          )}
      </div>

      {active && credentials}
    </>
  );
  return (
    <ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "rows" }} branch={!doctorOff && <BranchSelect ctx={d.ctx} branches={d.branches} active={d.branchId} path="/satusehat" />}>
      {done && <SuccessNotice message={done} />}
      {/* The fact that matters first: nothing reaches SATUSEHAT yet (no worker drains the queue and no live adapter exists). */}
      {!sending && <NotActive>{`Kirim data ke SATUSEHAT belum aktif, jadi data kunjungan menunggu di antrean klinik.`}</NotActive>}
      {doctorOff && <p className={muted}>Kunjungan Anda tampil di sini setelah klinik mulai mengirim data. Sekarang tidak ada yang perlu Anda kerjakan.</p>}
      {/* While nothing is sent, the rest is preparation: closed for who prepares it, not there for the doctor (AU-clinical-11). */}
      {sending ? body : !doctorOff && (
        <Disclosure summary="Persiapan" tone="heading" open={!!done}>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 pt-2">
            {p.environment !== "production" && <p className={muted}>Klinik ini memakai mode uji coba SATUSEHAT.</p>}
            {body}
          </div>
        </Disclosure>
      )}
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "loading" }}><LoadingList /></ListPage>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
