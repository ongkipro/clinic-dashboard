"use client";
// Daftar Pasien (PR-76, 19:75, T-041): one card with one toolbar row (search, filters, the applied filters), posted to the server (the
// query never goes into a URL), then the results with masked phone, MRN, registered branch and visit status (no clinical content),
// "Muat lagi" for the next page, and the staff member's own saved segments (filters only). Every write form posts its rendered context
// (HYG-009 B2-1) and a per-mount idempotency key.
import { cn } from "cn";
import { X } from "lucide-react";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import type { DataColumn } from "../../../../components/templates/data-table";
import { FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { LIST_PANE } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT, SECTION_H2 } from "../../../../components/ui/form-styles";
import { EmptyState, FilteredEmptyState } from "../../../../components/ui/states";
import { StateTile } from "../../../../components/ui/state-tile";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import { phoneHint } from "../../../../modules/patients/normalise";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { Filters, Row, Segment } from "../../../../modules/patients/search/search";
import { deleteSegmentAction, saveSegmentAction, searchAction, type SearchState, type SegmentState } from "./actions";
import { RELATION } from "../[id]/labels";
import { useFocusBack } from "./focus";

const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
// a calendar date only (no clock time, so no zone word is needed)
const date = (d: Date) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(d));
const LAST: Record<string, string> = { "30d": "Datang 30 hari terakhir", "90d": "Datang 90 hari terakhir", never: "Belum ada kunjungan di cabang Anda" };
const identity = (r: Row) => `${r.mrn} · lahir ${r.birthYear}`;
const guardian = (r: Row) => (r.guardian ? `Wali: ${r.guardian.name} (${RELATION[r.guardian.relation] ?? r.guardian.relation})` : null);
const phone = (r: Row) => r.maskedPhone ?? "Tanpa nomor HP";
// below 38em of room the branch stands under the phone number instead of in its own column, and the badge may wrap
const FOLD_BRANCH = "min-w-0 @min-[32em]:@max-[38em]:[&_tr>:nth-child(3)]:hidden";
const visiting = <StatusBadge tone="success" className="@max-[38em]:whitespace-normal!">Sedang berkunjung</StatusBadge>;
const COLUMNS: [DataColumn<Row>, ...DataColumn<Row>[]] = [
  { id: "nama", label: "Pasien", cell: (r) => <PersonCell name={r.fullName} href={`/pasien/${r.id}`} detail={<><span className="@min-[38em]:whitespace-nowrap">{identity(r)}</span>{guardian(r) && <span className="block">{guardian(r)}</span>}</>} /> },
  { id: "hp", label: "Nomor HP", cell: (r) => <><span className="tabular">{phone(r)}</span><span className={`${muted} hidden @min-[32em]:@max-[38em]:block`}>{r.registeredBranch}</span></>, off: (r) => !r.maskedPhone },
  { id: "cabang", label: "Cabang pendaftaran", cell: (r) => r.registeredBranch },
  // the search counts only the visits at branches the reader may see
  { id: "kunjungan", label: "Datang di cabang Anda", off: (r) => !r.openVisitBranch && !r.lastVisitAt,
    cell: (r) => (r.openVisitBranch ? <span className="grid justify-items-start gap-0.5">{visiting}<span className={muted}>{r.openVisitBranch}</span></span> : r.lastVisitAt ? date(r.lastVisitAt) : "Belum pernah") },
];

const FilterInputs = ({ f }: { f: Filters }) => (
  <>
    {f.branch_id && <input type="hidden" name="branch_id" value={f.branch_id} />}
    {f.last_visit && <input type="hidden" name="last_visit" value={f.last_visit} />}
    {f.visiting_now && <input type="hidden" name="visiting_now" value="on" />}
    {f.has_guardian && <input type="hidden" name="has_guardian" value="on" />}
  </>
);

export function PatientList({ ctx, branches, segments, head, start }: { ctx: RenderedContext; branches: { id: string; name: string }[]; segments: Segment[]; head: React.ReactNode; /** what the address asks for (?wali=1): searched once when the page opens */ start?: Filters }) {
  const [s, act, pending] = useActionState<SearchState, FormData>(searchAction, {});
  const n = s.n ?? 0;
  // "Hapus Filter" empties the form and the results until the next answer. The form remounts, so its uncontrolled fields take the new defaults.
  const [clearedAt, setClearedAt] = useState<number | null>(null);
  const cleared = clearedAt === n;
  const form = useRef<HTMLFormElement>(null);
  const box = useFocusBack(`${n}-${cleared}`);
  const filters = cleared ? {} : (s.filters ?? {});
  const query = cleared ? "" : (s.q ?? "");
  const searched = !cleared && Boolean(s.searched);
  const shown = cleared ? [] : (s.rows ?? []);
  const clear = () => setClearedAt(n);
  // A segment, or an applied filter that is dropped: the same posted search with these filters. Nothing left to search for empties the list.
  const run = (f: Filters, q: string) => {
    if (!form.current || pending) return;
    if (!q && Object.keys(f).length === 0) return clear();
    const data = new FormData(form.current);
    data.set("q", q);
    for (const k of ["branch_id", "last_visit", "visiting_now", "has_guardian"] as const) data.delete(k);
    if (f.branch_id) data.set("branch_id", f.branch_id);
    if (f.last_visit) data.set("last_visit", f.last_visit);
    if (f.visiting_now) data.set("visiting_now", "on");
    if (f.has_guardian) data.set("has_guardian", "on");
    startTransition(() => act(data));
  };
  const started = useRef(false);
  useEffect(() => {
    if (!start || started.current) return;
    started.current = true;
    run(start, "");
  });
  const without = (k: keyof Filters) => {
    const f = { ...filters };
    delete f[k];
    return f;
  };
  const applied: [string, Filters][] = [];
  if (filters.branch_id) applied.push([`Cabang: ${branches.find((b) => b.id === filters.branch_id)?.name ?? "Cabang"}`, without("branch_id")]);
  if (filters.last_visit) applied.push([LAST[filters.last_visit], without("last_visit")]);
  if (filters.visiting_now) applied.push(["Sedang berkunjung", without("visiting_now")]);
  if (filters.has_guardian) applied.push(["Punya wali", without("has_guardian")]);
  // Only results are a list to choose from: until then, and beside a patient whose address was opened directly, nothing is taken from the page.
  const beside = shown.length > 0;
  return (
    <div data-pane={beside ? "list" : undefined} className={cn("grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4", beside && LIST_PANE.root)}>
    {head}
    <div className={cn("grid grid-cols-[minmax(0,1fr)]", beside ? LIST_PANE.body : "min-w-0")}>
    <div ref={box} className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[1180px]:p-[24px]", beside && LIST_PANE.card)}>
      <div className="grid min-w-0 gap-1">
        <h2 data-focus tabIndex={-1} className={`${SECTION_H2} outline-none!`}>{searched ? `Hasil (${shown.length}${s.more ? "+" : ""})` : "Cari pasien"}</h2>
        <p className={muted}>
          {shown.length > 0 ? "Buka nama pasien untuk melihat datanya." : "Demi privasi, data pasien tampil setelah Anda mencari atau memilih filter."}
        </p>
      </div>
      <form ref={form} action={act} aria-label="Cari pasien" className={FILTER_FORM} key={`f-${n}-${cleared}`}>
        <ContextFields ctx={ctx} />
        <div className="flex min-w-0 gap-2 max-[699px]:w-full min-[700px]:max-w-96 min-[700px]:flex-[1_1_20rem]">
          <input name="q" type="search" aria-label="Cari nama, No. RM atau nomor HP" placeholder="Nama, No. RM, atau HP" defaultValue={query} autoComplete="off"
            className="h-8 max-md:h-[44px] pointer-coarse:h-[44px] w-full min-w-0 flex-1 rounded-md border border-input bg-background px-[12px] text-ellipsis text-base text-foreground shadow-xs outline-none placeholder:text-muted-foreground hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 md:text-sm" />
          <SubmitButton size="sm" variant="outline" pendingLabel="Mencari…" aria-disabled={pending}>Cari</SubmitButton>
        </div>
        <FilterFields>
          <Field label="Cabang pendaftaran">{(c) => (
            <FormSelect {...c} name="branch_id" defaultValue={filters.branch_id ?? ""}>
              <option value="">Semua cabang</option>
              {branches.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Kunjungan terakhir">{(c) => (
            <FormSelect {...c} name="last_visit" defaultValue={filters.last_visit ?? ""}>
              <option value="">Kapan saja</option>
              {Object.entries(LAST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </FormSelect>
          )}</Field>
          <label className="flex min-h-[var(--target)] cursor-pointer items-center gap-2 text-sm text-foreground"><input type="checkbox" name="visiting_now" className="size-4 accent-primary" defaultChecked={Boolean(filters.visiting_now)} /> Sedang berkunjung</label>
          <label className="flex min-h-[var(--target)] cursor-pointer items-center gap-2 text-sm text-foreground"><input type="checkbox" name="has_guardian" className="size-4 accent-primary" defaultChecked={Boolean(filters.has_guardian)} /> Punya wali</label>
        </FilterFields>
        {applied.length > 0 && (
          <ul aria-label="Filter aktif" className="m-0 flex min-w-0 list-none flex-wrap gap-2 p-0">
            {applied.map(([label, rest]) => (
              <li key={label} className="min-w-0">
                <Button type="button" variant="outline" size="sm" className="border-transparent bg-tint-select text-tint-ink hover:bg-tint-select-hover active:bg-tint-select-active" aria-label={`Lepas filter ${label}`} aria-disabled={pending} onClick={() => run(rest, query)}>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
                  <X aria-hidden="true" className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {shown.length > 0 && <Button type="button" variant="ghost" size="sm" onClick={clear}>Hapus Filter</Button>}
      </form>
      {segments.length > 0 && (
        <section aria-labelledby="segmen" className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 id="segmen" className="m-0 text-sm font-medium text-foreground">Segmen tersimpan</h3>
          <ul className="m-0 flex min-w-0 list-none flex-wrap gap-2 p-0">
            {segments.map((g) => (
              <li key={g.id} className="flex max-w-full min-w-0 items-center">
                <Button type="button" variant="outline" size="sm" className="min-w-0 shrink text-left whitespace-normal [overflow-wrap:anywhere]" aria-disabled={pending} onClick={() => run(g.filters, "")}>{g.name}</Button>
                <DeleteSegment ctx={ctx} id={g.id} name={g.name} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {!cleared && <FormNotice answer={s} />}
      {!searched && !(s.error && !cleared) && (
        <EmptyState art={<StateTile of="search" />} message="Ketik nama, No. RM, atau nomor HP, lalu tekan Cari." />
      )}
      {searched && shown.length === 0 && <FilteredEmptyState message={`Tidak ada pasien untuk pencarian atau filter ini.${phoneHint(query)}`} onClear={clear} />}
      <div data-slot={beside ? "list-rows" : undefined} className={beside ? LIST_PANE.rows : "contents"}>
      {shown.length > 0 && (
        <div data-rows="" className={FOLD_BRANCH}><TableOrRows label="Hasil pencarian pasien" columns={COLUMNS} rows={shown} rowKey={(r) => r.id} from="32em" row={(r) => (
          <WorkRow key={r.id} person name={r.fullName} href={`/pasien/${r.id}`} badge={r.openVisitBranch ? visiting : undefined}
            detail={[identity(r), guardian(r), phone(r), r.registeredBranch, r.openVisitBranch ? `sedang di ${r.openVisitBranch}` : r.lastVisitAt ? `datang ${date(r.lastVisitAt)}` : "belum pernah datang"].filter(Boolean).join(" · ")} />
        )} /></div>
      )}
      {shown.length > 0 && s.more && (
        <form action={act} aria-label="Muat lagi" className="grid justify-items-center">
          <ContextFields ctx={ctx} />
          <input type="hidden" name="q" value={query} />
          <FilterInputs f={filters} />
          <input type="hidden" name="after" value={shown[shown.length - 1].id} />
          <SubmitButton variant="outline" pendingLabel="Memuat…" aria-disabled={pending}>Muat lagi</SubmitButton>
        </form>
      )}
      {applied.length > 0 && searched && <SaveSegment ctx={ctx} filters={filters} />}
      </div>
    </div>
    </div>
    </div>
  );
}

function SaveSegment({ ctx, filters }: { ctx: RenderedContext; filters: Filters }) {
  const [s, act, pending] = useActionState<SegmentState, FormData>(saveSegmentAction, {});
  const id = useId();
  return (
    <form action={act} key={`s${s.n ?? 0}`} aria-label="Simpan segmen" className="grid min-w-0 gap-3 border-t border-border pt-4">
      <ContextFields ctx={ctx} /><Key />
      <FilterInputs f={filters} />
      <div className="grid min-w-0 gap-2">
        <label htmlFor={id} className="text-sm font-medium text-foreground">Simpan filter ini sebagai segmen</label>
        <div className="flex min-w-0 max-w-xl flex-wrap gap-2">
          <input id={id} name="name" aria-describedby={`${id}-h`} className={`${FIELD_INPUT} flex-1 basis-56`} defaultValue={s.name ?? ""} placeholder="Contoh: Pasien lama cabang pusat" />
          <SubmitButton variant="outline" aria-disabled={pending}>Simpan Segmen</SubmitButton>
        </div>
        <p id={`${id}-h`} className={muted}>Segmen tampil di atas daftar dan hanya Anda yang melihatnya. Tekan untuk memakai filter yang sama lagi.</p>
      </div>
      <FormNotice answer={s} />
    </form>
  );
}

function DeleteSegment({ ctx, id, name }: { ctx: RenderedContext; id: string; name: string }) {
  const [s, act, pending] = useActionState<SegmentState, FormData>(deleteSegmentAction, {});
  // Inline confirmation (HYG-AUDIT-22 P2): the first press only asks; Hapus deletes, Batal returns.
  const [confirm, setConfirm] = useState<boolean>();
  if (!confirm) {
    return (
      <>
        <Button type="button" variant="ghost" size="icon-sm" autoFocus={confirm === false} aria-label={`Hapus segmen ${name}`} onClick={() => setConfirm(true)}><X aria-hidden="true" className="text-muted-foreground" /></Button>
        {s.error && <span role="alert" className="text-sm text-destructive">{s.error}</span>}
      </>
    );
  }
  return (
    <form action={(f) => { setConfirm(false); act(f); }} key={`d${s.n ?? 0}`} aria-label={`Hapus segmen ${name}`} className="inline-flex min-w-0 flex-wrap items-center gap-2 pl-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="id" value={id} />
      <span className="text-sm">Hapus segmen ini?</span>
      <Button type="submit" variant="destructive" size="sm" aria-disabled={pending}>Hapus</Button>
      <Button type="button" variant="ghost" size="sm" autoFocus onClick={() => setConfirm(false)}>Batal</Button>
    </form>
  );
}
