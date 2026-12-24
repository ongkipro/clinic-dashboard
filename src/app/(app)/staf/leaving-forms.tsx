"use client";
// Someone leaves (P28, 0241): the end of a membership today or after the last working day, taking that day back, and the hand-over of what is
// left: another performer for an appointment, or chats, leads and follow-ups back to the shared list.
import { CalendarX2 } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button } from "../../../components/ui/button";
import { CopyText } from "../../../components/ui/copy-text";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormSelect } from "../../../components/ui/form-select";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type ActionState, endMembershipAction, endMembershipOnAction, releaseLeftAction, replaceStaffAction, withdrawEndAction } from "../../../modules/org/staff/actions";
import { ConfirmSubmit } from "../kasir/confirm";

type Run = (p: ActionState, f: FormData) => Promise<ActionState>;
// The control goes away with its success (the row or the section leaves the page), so the success is said in the page's live region.
function useSaid(run: Run) {
  const announce = useAnnounce();
  return useActionState<ActionState, FormData>(async (p, f) => {
    const r = await run(p, f);
    if (r.ok) announce(r.ok);
    return r;
  }, {});
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// `left`: one line per branch of what stays in this person's name. It informs, it never holds the end of access back (ACCESS-26).
export function EndMembership({ staffId, name, left, planned, canPlan, today, ctx }: {
  staffId: string; name: string; left: string[]; planned: string | null; canPlan: boolean; today: string; ctx: RenderedContext;
}) {
  const [ended, end, ending] = useSaid(endMembershipAction);
  const [set, plan] = useSaid(endMembershipOnAction);
  const [open, setOpen] = useState<boolean | null>(null); // false: closed with Batal, so focus goes back to the button
  const [when, setWhen] = useState("now");
  const [seen, setSeen] = useState(set.n);
  if (set.ok && seen !== set.n) { setSeen(set.n); setOpen(null); }
  if (!open) {
    return (
      <div className="grid gap-2">
        <p className="m-0 text-sm text-muted-foreground">Setelah diakhiri, staf ini tidak bisa masuk lagi. Riwayat klinis dan komisinya tetap tersimpan.</p>
        <Button type="button" variant="outline" autoFocus={open === false} onClick={() => setOpen(true)} className="justify-self-start text-destructive">Akhiri Keanggotaan</Button>
      </div>
    );
  }
  const later = canPlan && when === "day";
  const cancel = <Button type="button" variant="outline" autoFocus onClick={() => setOpen(false)}>Batal</Button>;
  return (
    <div className="grid min-w-0 gap-4">
      {left.length > 0 && (
        <div className="grid gap-1 rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-sm text-warning [overflow-wrap:anywhere]">
          <p className="m-0 font-medium">Masih atas nama {name}:</p>
          <ul className="m-0 grid list-disc gap-0.5 pl-5">{left.map((x) => <li key={x}>{x}</li>)}</ul>
          <p className="m-0">Tidak ada yang dibatalkan. Manajer cabang mendapat pemberitahuan untuk membaginya ke rekan lain.</p>
        </div>
      )}
      {canPlan && (
        <Field label="Kapan berhenti">
          {(c) => <FormSegmented {...c} aria-label="Kapan berhenti" value={when} onValueChange={(v) => v && setWhen(v)} options={[{ value: "now", label: "Sekarang" }, { value: "day", label: "Hari tertentu" }]} />}
        </Field>
      )}
      {later ? (
        <form action={plan} aria-label="Hari kerja terakhir" className="grid min-w-0 gap-4">
          <input type="hidden" name="staff" value={staffId} />
          <ContextFields ctx={ctx} />
          <Key key={set.n ?? 0} />
          <Field label="Hari kerja terakhir" help="Staf ini masih bisa masuk sampai hari itu selesai. Setelahnya ia tidak bisa dipilih untuk janji baru.">
            {(c) => <FormDatePicker {...c} name="last_day" min={today} defaultValue={planned ?? undefined} required />}
          </Field>
          {set.error && <FormNotice answer={set} />}
          <div className="flex flex-wrap gap-2">{cancel}<SubmitButton variant="destructive">Simpan Hari Terakhir</SubmitButton></div>
        </form>
      ) : (
        <form action={end} aria-label="Akhiri keanggotaan" className="grid min-w-0 gap-2">
          <input type="hidden" name="staff" value={staffId} />
          <ContextFields ctx={ctx} />
          <Key key={`k${ended.n ?? 0}`} />
          <p className="m-0">Akhiri keanggotaan sekarang? Semua sesi staf ini dicabut dan riwayatnya tetap tersimpan.</p>
          <div className="flex flex-wrap gap-2">{cancel}<Button type="submit" variant="destructive" aria-disabled={ending}>Akhiri Keanggotaan</Button></div>
          {ended.error && <FormNotice answer={ended} />}
        </form>
      )}
    </div>
  );
}

export function WithdrawEnd({ staffId, day, ctx }: { staffId: string; day: string; ctx: RenderedContext }) {
  const [state, action, pending] = useSaid(withdrawEndAction);
  return (
    <form action={action} aria-label="Batalkan rencana keluar" className="grid gap-2">
      <input type="hidden" name="staff" value={staffId} />
      <ContextFields ctx={ctx} />
      <Key key={`k${state.n ?? 0}`} />
      <p className="m-0 flex items-center gap-2 text-sm"><CalendarX2 aria-hidden="true" className="size-4 shrink-0 text-warning" />{`Hari kerja terakhir ${day}.`}</p>
      <ConfirmSubmit key={state.n ?? 0} label="Batalkan Rencana Keluar" variant="outline" pending={pending} ask="Staf ini tetap bekerja dan tetap bisa masuk setelah hari itu?" />
      {state.error && <FormNotice answer={state} />}
    </form>
  );
}

// `message`: the text for the patient, with {petugas} for the chosen colleague; it can be copied as soon as one is chosen.
export function ReplaceStaff({ appointmentId, patient, options, ctx, message }: { appointmentId: string; patient: string; options: { id: string; name: string }[]; ctx: RenderedContext; message?: string }) {
  const [state, action] = useSaid(replaceStaffAction);
  const [to, setTo] = useState("");
  const chosen = options.find((o) => o.id === to);
  return (
    <form action={action} aria-label={`Ganti petugas ${patient}`} className="grid min-w-0 gap-2">
      <input type="hidden" name="appointment" value={appointmentId} />
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="min-w-48"><FormSelect name="to" aria-label={`Petugas pengganti untuk ${patient}`} required requiredMessage="Pilih petugas pengganti." placeholder="Pilih pengganti" value={to} onValueChange={setTo}
          options={[{ value: "", label: "Pilih pengganti", disabled: true }, ...options.map((o) => ({ value: o.id, label: o.name }))]} /></div>
        <SubmitButton variant="outline">Ganti<span className="sr-only"> petugas {patient}</span></SubmitButton>
        {message && chosen && <CopyText label="Salin Pesan" text={message.replace("{petugas}", chosen.name)} name={`pesan untuk ${patient}`} />}
      </div>
      {state.error && <FormNotice answer={state} />}
    </form>
  );
}

export function ReleaseLeft({ staffId, branchId, kind, label, ctx }: { staffId: string; branchId: string; kind: string; label: string; ctx: RenderedContext }) {
  const [state, action, pending] = useSaid(releaseLeftAction);
  return (
    <form action={action} aria-label={`Kembalikan ${label}`} className="grid gap-2">
      <input type="hidden" name="staff" value={staffId} /><input type="hidden" name="branch" value={branchId} /><input type="hidden" name="kind" value={kind} />
      <ContextFields ctx={ctx} />
      <Key key={`k${state.n ?? 0}`} />
      <ConfirmSubmit key={state.n ?? 0} label="Kembalikan ke Daftar" variant="outline" pending={pending} ariaLabel={`Kembalikan ${label} ke daftar bersama`} ask={`Kembalikan ${label} ke daftar bersama supaya rekan lain bisa mengambilnya?`} />
      {state.error && <FormNotice answer={state} />}
    </form>
  );
}
