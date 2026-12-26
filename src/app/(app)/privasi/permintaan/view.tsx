// UX-30 ▸ Permintaan presentational views (PR-50; T-121): the list of patients and of people who are no patient, and one patient's request with its next step first. Both show the right, the
// requester and the No. RM only (never patient name or clinical content), the 72 h deadline and the state.
import { cn } from "cn";
import { BookText, Building2, CircleCheck, FileCheck2, FileText, Inbox, Plus, ShieldAlert } from "lucide-react";
import Link from "next/link";
import type { Role } from "../../../../auth/policy";
import { pageTabsFor } from "../../../../components/shell/nav";
import type { DataColumn } from "../../../../components/templates/data-table";
import { FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { SettingsFrame } from "../../../../components/templates/settings-frame";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_LABEL, SECTION_H2, SURFACE_CARD, SURFACE_PANEL } from "../../../../components/ui/form-styles";
import type { LinkTabItem } from "../../../../components/ui/link-tabs";
import { BlockedState } from "../../../../components/ui/states";
import { ReadyText } from "../../../../components/ui/ready-text";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { longDay, longTime, REFUSED_BECAUSE, repliesFor, type ReplyKey, REQUEST_REPLIES, requestReply } from "../../../../lib/ready-messages";
import type { RenderedContext } from "../../../../modules/org/context/context";
import {
  allowedLinkKinds,
  CHANNEL_LABEL,
  CORRECTION_SCOPE_LABEL,
  deadlineAt,
  type DsrDetail,
  type DsrLinkOptions,
  type DsrListRow,
  erasurePlan,
  IDENTITY_METHOD_LABEL,
  LEGAL_BASIS,
  minutesLeft,
  OUTCOME_BASIS_LABEL,
  RESTRICTION_PURPOSE_LABEL,
  RIGHT_LABEL,
  RIGHTS,
  urgency,
} from "../../../../modules/privacy/requests";
import type { ContactRow } from "../../../../modules/privacy/contacts/contacts";
import { at, PURPOSE, type Section, SECTIONS, timeLeft } from "../labels";
import { EXPIRED } from "../lewat-masa-simpan/labels";
import type { CopyTaskFor } from "../../../../modules/privacy/copy-tasks";
import { AssignDsrForm, BindSubjectForm, CloseDsrForm, ConfirmCopyHandoffForm, CopyReadyForm, LinkEvidenceForm, MoveCopyTaskForm, SendCopyTaskForm, VerifyIdentityForm } from "./forms";
import { changedWords, counts, evidenceOf, type Filter, type From, FROM_KEY, LINK_KIND, nextStep, OUTCOME, REFUSED, REQUESTER, shapeList, STATE, stateOf, type Step, URGENCY, type ViewRow } from "./model";

export const LIST = { label: "Permintaan Data", href: "/privasi/permintaan" };

const q = (f: Filter, o: Partial<{ status: string; hak: string | null; from: From }> = {}) => {
  const p = new URLSearchParams();
  const status = o.status ?? f.state;
  const hak = o.hak === undefined ? f.right : o.hak;
  if (status !== "open") p.set("status", status);
  const from = o.from ?? f.from;
  if (from !== "all") p.set("dari", FROM_KEY[from]);
  if (hak) p.set("hak", hak);
  const s = p.toString();
  return `${LIST.href}${s ? `?${s}` : ""}`;
};

// The owner has these pages in the menu, so the shared tab bar links them. An Admin Pusat with the data-protection duty has none
// (19 §2.14) and crosses between them, and to the breach register, only here.
type Page = "permintaan" | "kebijakan";
export function segments(active: Section | Page, role: string): LinkTabItem[] {
  const shared = pageTabsFor(role as Role, "privasi").length > 0;
  if (shared && !(active in SECTIONS)) return [];
  return [
    ...(Object.keys(SECTIONS) as Section[]).map((s) => ({
      label: SECTIONS[s],
      href: s === "persetujuan" ? "/privasi" : `/privasi?bagian=${s}`,
      active: active === s,
    })),
    ...(shared ? [] : [
      { label: "Permintaan", href: LIST.href, active: active === "permintaan" },
      { label: "Kebijakan", href: "/privasi/kebijakan", active: active === "kebijakan" },
    ]),
  ];
}
// On Privasi itself the sections are the column of a settings page: the shared tab bar stands above, and two tracks would look alike.
const ICONS = [FileCheck2, Building2, ShieldAlert, Inbox, BookText];
export function Segments({ active, role, body, children }: { active: Section; role: string; body?: "fill" | "pair"; children?: React.ReactNode }) {
  return (
    <SettingsFrame label="Bagian" body={body} items={segments(active, role).map((x, i) => { const Icon = ICONS[i]; return { ...x, icon: <Icon aria-hidden="true" /> }; })}>
      {children}
    </SettingsFrame>
  );
}

const sub = "block text-xs font-normal text-muted-foreground";
const status = (r: ViewRow) => (
  <span className="inline-flex flex-wrap gap-1.5">
    <StatusBadge tone={r.contact ? r.contact.badge.tone : STATE[r.state].tone}>{r.contact ? r.contact.badge.label : r.outcome ?? stateOf(r.state, !!r.assignee).label}</StatusBadge>
    {(r.urgency === "overdue" || r.urgency === "due_soon") && <StatusBadge tone={URGENCY[r.urgency].tone}>{URGENCY[r.urgency].label}</StatusBadge>}
    {r.state !== "closed" && !r.verified && <StatusBadge tone="blocked">Belum diverifikasi</StatusBadge>}
  </span>
);
const COLUMNS: [DataColumn<ViewRow>, ...DataColumn<ViewRow>[]] = [
  {
    id: "hak", label: "Permintaan",
    cell: (r) => <ItemCell name={r.right} href={r.href} />,
  },
  { id: "pemohon", label: "Pemohon", cell: (r) => r.who },
  {
    id: "tenggat", label: "Tenggat",
    cell: (r) => (
      <>
        <span className="block min-w-[9rem]">{`${at(r.due)} WIB`}</span>
        {r.state === "closed"
          ? <span className={sub}>{r.late ? "Ditutup lewat tenggat" : "Ditutup tepat waktu"}</span>
          : <span className={cn(sub, r.left < 0 && "font-medium text-destructive")}>{timeLeft(r.left)}</span>}
      </>
    ),
  },
  {
    id: "petugas", label: "Petugas",
    cell: (r) => r.contact ? <><span className="block">{r.contact.result || "Belum dijawab"}</span><span className={sub}>{`Diteruskan ${r.contact.by}`}</span></> : (
      <>
        <span className="block">{r.assignee ?? "Belum ditugaskan"}</span>
        {r.assignee && !r.assigneeActive && r.state !== "closed" && <span className={cn(sub, "font-medium text-destructive")}>Tidak aktif, tugaskan ulang</span>}
      </>
    ),
  },
  {
    id: "status", label: "Status",
    cell: (r) => status(r),
  },
];

const FROM: Record<From, string> = { all: "Semua orang", patient: "Pasien", contact: "Calon pasien" };
export function RequestListView({ rows, contacts, filter, now, role }: { rows: DsrListRow[]; contacts: ContactRow[]; filter: Filter; now: Date; role: string }) {
  const list = shapeList(rows, contacts, filter, now);
  const n = (f: Filter) => shapeList(rows, contacts, f, now).length;
  const c = counts(shapeList(rows, contacts, { state: "open", right: null, from: "all" }, now));
  const none = rows.length + contacts.length === 0;
  const state =
    none ? { kind: "empty" as const, message: "Belum ada permintaan. Permintaan pasien dicatat di sini. Permintaan calon pasien diteruskan staf dari halaman chat atau lead." }
    : list.length === 0 ? { kind: "filtered-empty" as const, message: "Tidak ada permintaan untuk filter ini.", clearHref: `${LIST.href}?status=all` }
    : { kind: "rows" as const };
  return (
    <ListPage noun="permintaan"
      pane
      as="section"
      title={LIST.label}
      subtitle="Permintaan pasien dan calon pasien atas datanya. Dijawab dalam 3×24 jam."
      secondary={[{ label: EXPIRED.label, href: EXPIRED.href }]}
      primaryAction={{ label: "Catat Permintaan", href: `${LIST.href}/baru`, icon: <Plus aria-hidden="true" /> }}
      tabs={segments("permintaan", role)}
      filters={none ? undefined : (["open", "closed", "all"] as const).map((s) => ({
        label: s === "open" ? "Terbuka" : s === "closed" ? "Ditutup" : "Semua",
        href: q(filter, { status: s }),
        active: filter.state === s,
        count: n({ ...filter, state: s }),
      }))}
      toolbar={!none ? (
        <form method="get" action={LIST.href} aria-label="Filter permintaan" className={`${FILTER_FORM} max-[699px]:w-full min-[700px]:flex-1 beside:flex-[1_1_100%]`}>
          {filter.state !== "open" && <input type="hidden" name="status" value={filter.state} />}
          <FilterFields applied={[
            ...(filter.from !== "all" ? [{ label: `Dari: ${FROM[filter.from]}`, clearHref: q(filter, { from: "all" }) }] : []),
            ...(filter.right ? [{ label: `Hak: ${RIGHT_LABEL[filter.right]}`, clearHref: q(filter, { hak: null }) }] : []),
          ]}>
            <div className="grid min-w-0 gap-1.5">
              <label className={FIELD_LABEL} htmlFor="dari">Dari siapa</label>
              <FormSelect id="dari" name="dari" defaultValue={filter.from === "all" ? "" : FROM_KEY[filter.from]}>
                <option value="">{`${FROM.all} (${n({ ...filter, from: "all" })})`}</option>
                {(["patient", "contact"] as const).map((f) => <option key={f} value={FROM_KEY[f]}>{`${FROM[f]} (${n({ ...filter, from: f })})`}</option>)}
              </FormSelect>
            </div>
            <div className="grid min-w-0 gap-1.5">
              <label className={FIELD_LABEL} htmlFor="hak">Hak yang diminta</label>
              <FormSelect id="hak" name="hak" defaultValue={filter.right ?? ""}>
                <option value="">{`Semua hak (${n({ ...filter, right: null })})`}</option>
                {RIGHTS.map((r) => <option key={r} value={r}>{`${RIGHT_LABEL[r]} (${n({ ...filter, right: r })})`}</option>)}
              </FormSelect>
            </div>
          </FilterFields>
          {(c.overdue > 0 || c.unverified > 0) && (
            <p className="m-0 flex min-w-0 flex-wrap items-center gap-2 text-sm text-muted-foreground min-[700px]:ml-auto">
              {c.overdue > 0 && <StatusBadge tone="danger">{`${c.overdue} lewat tenggat`}</StatusBadge>}
              {c.unverified > 0 && <span>{`${c.unverified} belum diverifikasi`}</span>}
            </p>
          )}
        </form>
      ) : undefined}
      state={state}
    >
      <TableOrRows from="48em" label="Permintaan data" columns={COLUMNS} rows={list} rowKey={(r) => r.id} row={(r) => (
        <WorkRow key={r.id} name={r.right} href={r.href} badge={status(r)}
          detail={r.contact ? [r.who, r.state === "closed" ? r.contact.result : `Tenggat ${at(r.due)} WIB, ${timeLeft(r.left)}`].filter(Boolean).join(" · ") : `${r.who} · Tenggat ${at(r.due)} WIB${r.state === "closed" ? (r.late ? ", ditutup lewat tenggat" : ", ditutup tepat waktu") : `, ${timeLeft(r.left)}`} · ${r.assignee ?? "Belum ditugaskan"}${r.assignee && !r.assigneeActive && r.state !== "closed" ? " (tidak aktif, tugaskan ulang)" : ""}`} />
      )} />
    </ListPage>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="m-0 text-sm text-foreground [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

// One step of the request. The next one stands open; another one the officer may also take waits behind its title.
function Part({ id, title, note, main, children }: { id: string; title: string; note?: string; main: boolean; children: React.ReactNode }) {
  if (!main) {
    return (
      <Disclosure id={id} summary={title} tone="heading" className={`${SURFACE_PANEL} px-4 py-1 min-[700px]:px-6`}>
        <div className="grid min-w-0 gap-3 pb-4 pt-1">
          {note && <p className={FIELD_HINT}>{note}</p>}
          {children}
        </div>
      </Disclosure>
    );
  }
  return (
    <section aria-labelledby={id} data-step="next" className={`grid min-w-0 gap-4 ${SURFACE_CARD}`}>
      <div className="grid min-w-0 gap-1">
        <h2 id={id} className={SECTION_H2}>{title}</h2>
        {note && <p className={FIELD_HINT}>{note}</p>}
      </div>
      {children}
    </section>
  );
}

// Why nothing can be linked yet, and what makes it possible. A refusal needs no evidence (dsr_close).
const REFUSE = <p className={FIELD_HINT}>Kalau permintaannya ditolak, langsung buka Tutup permintaan di bawah.</p>;
function NoEvidence({ detail }: { detail: DsrDetail }) {
  if (detail.right === "correction" && detail.correctionScope === "demographic") return (
    <div className="grid min-w-0 gap-1 text-sm">
      <p className="m-0">Data pasien belum diubah sejak permintaan ini diterima. Kasir, manajer, atau dokter mengubahnya lewat Ubah Data di halaman pasien, lalu perubahannya muncul di sini.</p>
      <Button asChild variant="outline" className="my-1 justify-self-start"><Link prefetch={false} href={`/pasien/${detail.patientId}`} className="no-underline">Buka Pasien</Link></Button>
      {REFUSE}
    </div>
  );
  if (detail.right === "correction") return <><p className="m-0 text-sm">Belum ada bukti. Dokter memperbaiki rekam medisnya dulu.</p>{REFUSE}</>;
  return (
    <div className="grid min-w-0 gap-1 text-sm">
      <p className="m-0">Belum ada bukti. Persetujuan pasien ditarik dulu di halaman pasien.</p>
      <Button asChild variant="outline" className="my-1 justify-self-start"><Link prefetch={false} href={`/pasien/${detail.patientId}?bagian=persetujuan`} className="no-underline">Buka Persetujuan Pasien</Link></Button>
      {REFUSE}
    </div>
  );
}

const NEXT_NOTE: Record<Step, string | undefined> = {
  pasien: "Pasien hanya bisa dipilih sebelum identitas pemohon diverifikasi.",
  identitas: "Identitas pemohon belum diverifikasi. Permintaan baru bisa diproses setelah ini.",
  salinan: "Cabang membuat salinannya dan dokter memeriksanya, lalu serah terimanya dicatat di sini.",
  bukti: "Bukti menunjukkan bahwa permintaan ini sudah dipenuhi.",
  tutup: undefined,
};

export function RequestDetailView({ detail, options, copy, ctx, facts }: { detail: DsrDetail; options: DsrLinkOptions; copy: CopyTaskFor; ctx: RenderedContext; facts?: { contact: string } }) {
  const u = urgency(detail, detail.now);
  const closed = detail.state === "closed";
  const next = nextStep(detail, options);
  const verified = detail.identityVerifiedAt;
  const items = evidenceOf(options, detail.links);
  const broken = detail.links.filter((l) => !l.clusterValid);
  const takesEvidence = !!detail.patientId && allowedLinkKinds(detail).length > 0 && broken.length === 0;
  const plan = detail.right === "erasure" ? erasurePlan(detail.hasClinicalRecords) : null;
  // Only the copy a doctor checked is handed over (CLINICAL-39; dsr_confirm_copy_handoff refuses the rest); without a task only one from before 0239.
  const { task } = copy;
  const copies = options.unconfirmedRecordCopies.filter((x) => (task ? x.id === task.copy_request_id : copy.old_copies.includes(x.id)));
  const elsewhere = task && !task.approved_at ? copy.branches.filter((b) => b.id !== task.branch_id) : [];
  const handed = detail.right === "access" ? options.recordCopies[0] : undefined;
  const wibInput = (t: Date) => new Date(t.getTime() + 7 * 3_600_000).toISOString().slice(0, 19); // as the form's time field posts it
  const step = { ctx, id: detail.id };
  const replies = repliesFor({ right: detail.right, verified: !!verified, closed, outcome: detail.outcome });
  const purposes = detail.restrictionStatuses.map((s) => RESTRICTION_PURPOSE_LABEL[s.purpose].toLowerCase()).join(", ");
  const changedNow = detail.links.flatMap((l) => l.changed ?? []);
  const words = {
    at: longTime(detail.receivedAt), due: longTime(deadlineAt(detail.receivedAt)), today: longDay(detail.now), contact: facts?.contact,
    ready: copy.ready ? longDay(new Date(copy.ready.ready_on)) : undefined, branch: copy.ready?.branch_name, purpose: purposes || undefined,
    reason: detail.outcomeBasisCode ? REFUSED_BECAUSE[detail.outcomeBasisCode] : undefined,
    kind: changedNow.length > 0 ? changedWords(changedNow).toLowerCase() : undefined,
  };
  const reply = (k: ReplyKey) => <ReadyText key={k} name={REQUEST_REPLIES[k][0]} text={requestReply(k, words)} />;
  const done = [
    detail.patientId && `Pasien: ${detail.mrn ?? "sudah dipilih"}`,
    verified && `Identitas diverifikasi: ${detail.identityMethod ? `${IDENTITY_METHOD_LABEL[detail.identityMethod]}, ` : ""}${at(verified)} WIB`,
    task?.approved_at && `Salinan diperiksa ${task.approved_by ?? "dokter"}: ${at(new Date(task.approved_at))} WIB`,
    handed && `Salinan diserahkan: ${at(handed.handedOffAt)} WIB`,
    detail.links.length > 0 && broken.length === 0 && `Bukti ditautkan: ${detail.links.length}`,
  ].filter((x): x is string => !!x);

  return (
    <Announcer>
      <PageTitle
        title="Detail Permintaan Data"
        back={LIST}
        status={stateOf(detail.state, !!detail.assignedTo)}
        subtitle={`${RIGHT_LABEL[detail.right]} · ${REQUESTER[detail.requester]} · ${detail.mrn ?? "Pasien belum dipilih"}`}
        avatar={<FileText />}
        facts={[
          ...(closed ? [] : [["Batas 3×24 jam", <span key="batas" className="inline-flex flex-wrap items-center gap-2">
            {timeLeft(minutesLeft(detail.receivedAt, detail.now))}
            {u !== "on_track" && <StatusBadge tone={URGENCY[u].tone}>{URGENCY[u].label}</StatusBadge>}
          </span>] as [string, React.ReactNode]]),
          ["Tenggat", `${at(deadlineAt(detail.receivedAt))} WIB`],
          ["Diterima", `${CHANNEL_LABEL[detail.channel]}, ${at(detail.receivedAt)} WIB`],
        ]}
      />
      <Announcement />
      <div className="@container min-w-0">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[58em]:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="grid min-w-0 gap-4">
            {done.length > 0 && !closed && (
              <ul aria-label="Langkah yang selesai" className={`m-0 grid min-w-0 list-none gap-1.5 text-sm ${SURFACE_CARD}`}>
                {done.map((x) => (
                  <li key={x} className="flex min-w-0 items-start gap-2 text-muted-foreground">
                    <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{x}</span>
                  </li>
                ))}
              </ul>
            )}

            {detail.outcome && (
              <section aria-labelledby="hasil" className={`grid min-w-0 gap-3 ${SURFACE_CARD}`}>
                <h2 id="hasil" className={SECTION_H2}>{`Hasil: ${OUTCOME[detail.outcome]}`}</h2>
                <dl className="m-0 grid min-w-0 gap-3">
                  {detail.outcomeBasisCode && <Fact label="Alasan">{OUTCOME_BASIS_LABEL[detail.outcomeBasisCode]}</Fact>}
                  {detail.deliveryConfirmedAt && detail.deliveryChannel && (
                    <Fact label="Hasil disampaikan">{`${CHANNEL_LABEL[detail.deliveryChannel]}, ${at(detail.deliveryConfirmedAt)} WIB, tanda terima ${detail.deliveryRef ?? "tidak tercatat"}`}</Fact>
                  )}
                  {detail.withdrawalSource && <Fact label="Dibatalkan pemohon">{`${CHANNEL_LABEL[detail.withdrawalSource]}. Keterangan petugas: ${detail.withdrawalAttestation}`}</Fact>}
                  {detail.outcomeNote && <Fact label="Catatan">{detail.outcomeNote}</Fact>}
                  {detail.closedAt && <Fact label="Ditutup">{`${at(detail.closedAt)} WIB`}</Fact>}
                </dl>
              </section>
            )}

            {broken.length > 0 && !closed && <BlockedState reason={REFUSED.cluster_changed} unblock="Permintaan ini hanya bisa ditutup sebagai dibatalkan pemohon sampai data pasiennya diperiksa lagi" />}
            {plan && !closed && <p className="m-0 text-sm text-muted-foreground">{plan.basis}</p>}

            {detail.right === "restriction" && detail.restrictionStatuses.length > 0 && !closed && (
              <section aria-labelledby="status-pembatasan" className={`grid min-w-0 gap-2 ${SURFACE_CARD}`}>
                <h2 id="status-pembatasan" className={SECTION_H2}>Penggunaan data yang dibatasi</h2>
                <ul className="m-0 grid list-none gap-2 p-0 text-sm">
                  {detail.restrictionStatuses.map((s) => (
                    <li key={s.purpose} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <span>{RESTRICTION_PURPOSE_LABEL[s.purpose]}</span>
                      <StatusBadge tone={s.status === "still_active" ? "danger" : "success"}>
                        {s.status === "still_active" ? "Persetujuan masih aktif" : s.status === "applied" ? "Persetujuan sudah ditarik" : "Tidak ada persetujuan aktif"}
                      </StatusBadge>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {!closed && !detail.patientId && !verified && (
              <Part id="langkah-pasien" title="Pilih pasien" note={NEXT_NOTE.pasien} main><BindSubjectForm {...step} main /></Part>
            )}
            {!closed && !verified && (
              <Part id="langkah-identitas" title="Verifikasi identitas pemohon" note={next === "identitas" ? NEXT_NOTE.identitas : "Tanpa pasien, bukti tidak bisa ditautkan ke permintaan ini."} main={next === "identitas"}>
                <VerifyIdentityForm {...step} main={next === "identitas"} requester={detail.requester} />
              </Part>
            )}
            {!closed && verified && detail.right === "access" && takesEvidence && (next === "salinan" || copies.length > 0) && (
              <Part id="langkah-salinan" title={next === "salinan" ? "Serah terima salinan rekam medis" : "Serah terima salinan lain"} note={next === "salinan" ? NEXT_NOTE.salinan : undefined} main={next === "salinan"}>
                {task?.again && <p className="m-0 text-sm">{`Ada isi rekam medis baru setelah salinan ini diperiksa. Bila belum diserahkan, minta ${task.branch_name} membuat dan memeriksa salinan baru dulu.`}</p>}
                {task && !task.approved_at
                  ? <p className="m-0 text-sm">{`Diteruskan ke ${task.branch_name}, ${at(new Date(task.sent_at))} WIB. Serah terima dibuka setelah dokter di sana memeriksa salinannya.`}</p>
                  : !task && copy.branches.length > 0 && copies.length === 0 ? <SendCopyTaskForm {...step} main={next === "salinan"} branches={copy.branches} />
                  : <ConfirmCopyHandoffForm {...step} main={next === "salinan"} verifiedAt={verified} copies={copies} fileKnown={task?.file_known === true} />}
                {!task && copy.branches.length > 0 && copies.length > 0 && <Disclosure summary="Minta dokter memeriksa salinannya dulu"><div className="pt-1"><SendCopyTaskForm {...step} main={false} branches={copy.branches} /></div></Disclosure>}
                {elsewhere.length > 0 && <Disclosure summary="Pindahkan ke cabang lain"><div className="pt-1"><MoveCopyTaskForm {...step} main={false} branches={elsewhere} /></div></Disclosure>}
                {copy.branches.length > 0 && (
                  <Disclosure summary={copy.ready ? `Salinan siap ${longDay(new Date(copy.ready.ready_on))} di ${copy.ready.branch_name}` : "Salinan siap tanggal"} open={!!task?.approved_at && !copy.ready}>
                    <div className="pt-1"><CopyReadyForm ctx={ctx} id={detail.id} branches={copy.branches} today={wibInput(detail.now).slice(0, 10)} last={wibInput(new Date(detail.now.getTime() + 60 * 86_400_000)).slice(0, 10)} ready={copy.ready?.ready_on ?? null} /></div>
                  </Disclosure>
                )}
                {copies.length === 0 && REFUSE}
              </Part>
            )}
            {!closed && verified && takesEvidence && next !== "salinan" && (items.length > 0 || next === "bukti") && (
              <Part id="langkah-bukti" title={next === "bukti" ? "Tautkan bukti" : "Tautkan bukti lain"} note={next === "bukti" ? NEXT_NOTE.bukti : undefined} main={next === "bukti"}>
                {items.length > 0 ? <LinkEvidenceForm {...step} main={next === "bukti"} items={items} /> : <NoEvidence detail={detail} />}
              </Part>
            )}
            {!closed && (
              <Part id="langkah-tutup" title="Tutup permintaan" main={next === "tutup"}>
                <CloseDsrForm {...step} main={next === "tutup"} detail={{ identityVerifiedAt: verified, right: detail.right, correctionScope: detail.correctionScope }} given={handed && { at: wibInput(handed.handedOffAt), ref: handed.handoffRef }} />
              </Part>
            )}
          </div>

          <div className="grid min-w-0 gap-4">
            <section aria-labelledby="data-permintaan" className={`grid min-w-0 gap-3 ${SURFACE_CARD}`}>
              <h2 id="data-permintaan" className={SECTION_H2}>Data permintaan</h2>
              <dl className="m-0 grid min-w-0 gap-3">
                <Fact label="Hak">
                  {RIGHT_LABEL[detail.right]}{detail.correctionScope ? `, ${CORRECTION_SCOPE_LABEL[detail.correctionScope]}` : ""}
                  <span className={sub}>{LEGAL_BASIS[detail.right]}</span>
                </Fact>
                <Fact label="Pemohon">{REQUESTER[detail.requester]}</Fact>
                <Fact label="Pasien">{detail.mrn ?? "Belum dipilih"}</Fact>
                <Fact label="Identitas pemohon">{verified && detail.identityMethod ? `${IDENTITY_METHOD_LABEL[detail.identityMethod]}, ${at(verified)} WIB` : "Belum diverifikasi"}</Fact>
                <Fact label="Petugas">{detail.assigneeName ?? "Belum ditugaskan"}</Fact>
              </dl>
              {detail.assignedTo && !detail.assigneeActive && !closed && <StatusBadge tone="warning">Petugas tidak aktif, tugaskan ulang</StatusBadge>}
              {!closed && verified && (
                <Disclosure summary={detail.assignedTo ? "Ganti petugas" : "Tugaskan petugas"}>
                  <div className="pt-1"><AssignDsrForm {...step} assignedTo={detail.assignedTo} officers={detail.officers} /></div>
                </Disclosure>
              )}
            </section>
            {facts && (
              <section aria-labelledby="pesan-siap" className={`grid min-w-0 gap-3 ${SURFACE_CARD}`}>
                <div className="grid min-w-0 gap-1">
                  <h2 id="pesan-siap" className={SECTION_H2}>Pesan untuk pemohon</h2>
                  <p className={FIELD_HINT}>Salin, lengkapi yang di dalam kurung siku, lalu kirim dari ponsel klinik. Sebut jenis datanya saja, jangan isi rekam medis.</p>
                </div>
                {replies.slice(0, 2).map(reply)}
                <Disclosure summary="Pesan lain"><div className="grid min-w-0 gap-3 pt-1">{(Object.keys(REQUEST_REPLIES) as ReplyKey[]).filter((k) => !replies.slice(0, 2).includes(k)).map(reply)}</div></Disclosure>
              </section>
            )}
            {(detail.links.length > 0 || closed) && (
              <section aria-labelledby="bukti-tertaut" className={`grid min-w-0 gap-2 ${SURFACE_CARD}`}>
                <h2 id="bukti-tertaut" className={SECTION_H2}>{`Bukti yang ditautkan (${detail.links.length})`}</h2>
                {detail.links.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Tidak ada bukti yang ditautkan.</p> : (
                  <ul className="m-0 grid list-none divide-y divide-border p-0 text-sm">
                    {detail.links.map((l) => (
                      <li key={l.id} className="grid min-w-0 justify-items-start gap-1 py-2.5 first:pt-0 last:pb-0">
                        <span className="font-medium [overflow-wrap:anywhere]">{LINK_KIND[l.kind]}</span>
                        <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {[l.changed?.length && changedWords(l.changed), l.purpose && (PURPOSE[l.purpose] ?? "Persetujuan"), l.handoffRef && `Tanda terima ${l.handoffRef}`, `ditautkan ${at(l.createdAt)} WIB`].filter(Boolean).join(", ")}
                        </span>
                        <StatusBadge tone={l.clusterValid ? "success" : "danger"}>{l.clusterValid ? "Milik pasien ini" : "Bukan lagi milik pasien ini"}</StatusBadge>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </Announcer>
  );
}
