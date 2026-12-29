"use client";
// Tindak Lanjut of one application (0405): the next date and who holds it. Either may be empty. What holds now is always in view; the form that
// changes it is folded (native details, so it opens without scripts and stays open with its answer in it).
import { useState } from "react";
import { Facts } from "../../../../components/templates/facts";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { Disclosure } from "../../../../components/ui/disclosure";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { NativeSelect } from "../../../../components/ui/native-select";
import { Notice } from "../../../../components/ui/notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { usePostHere } from "../../_lib/use-post";

const DAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });

export function FollowForm({ id, on, assigned, staff, today, latest }: {
  id: string; on: string | null; assigned: { id: string; name: string } | null; staff: { id: string; name: string }[]; today: string; latest: string;
}) {
  const { busy, run, refresh, alert } = usePostHere();
  // What this form showed or saved last, not what a refresh after the other form brought: a colleague's change is refused, never overwritten.
  const [seen, setSeen] = useState({ on, by: assigned?.id ?? null });
  const [saved, setSaved] = useState(false);
  // Someone who left or changed role still holds it until another is chosen.
  const people = assigned && !staff.some((x) => x.id === assigned.id) ? [assigned, ...staff] : staff;
  return (
    <FormSection id="pengajuan-lanjut" title="Tindak lanjut" action={on && on < today && <StatusBadge tone="danger">Terlambat</StatusBadge>}>
      <Facts rows={[
        ["Tanggal berikutnya", on ? DAY.format(new Date(`${on}T00:00:00Z`)) : "Belum ada tanggal"],
        ["Penanggung jawab", assigned?.name ?? "Belum ada yang menangani"],
      ]} />
      <Disclosure summary="Ubah Tanggal atau Penanggung Jawab">
        <form
          method="post"
          className="grid min-w-0 gap-4 pt-3"
          aria-label="Tindak lanjut"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const next = { on: String(f.get("on") ?? "") || null, by: String(f.get("who") ?? "") || null };
            setSaved(false);
            run("demo-application-follow", { id, followUpOn: next.on, assignedTo: next.by, seenOn: seen.on, seenBy: seen.by }, () => { setSeen(next); setSaved(true); refresh(); });
          }}
        >
          <Field id="lanjut-tanggal" label="Hubungi lagi pada">
            {(c) => <FormDatePicker {...c} name="on" defaultValue={on ?? ""} min={on && on < today ? on : today} max={latest} />}
          </Field>
          <Field id="lanjut-orang" label="Ditangani oleh">
            {(c) => (
              <NativeSelect {...c} name="who" defaultValue={assigned?.id ?? ""}>
                <option value="">Belum dipilih</option>
                {people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </NativeSelect>
            )}
          </Field>
          {alert}
          {saved && <Notice tone="success">Tindak lanjut disimpan.</Notice>}
          <FormFoot><Button type="submit" variant="outline" aria-disabled={busy} aria-busy={busy}>Simpan Tindak Lanjut</Button></FormFoot>
        </form>
      </Disclosure>
    </FormSection>
  );
}
