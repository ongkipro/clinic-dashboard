"use client";
// Tindak Lanjut of one application (0405): the next date and who holds it. Either may be empty.
import { FormDatePicker } from "../../../../components/ui/form-date";
import { NativeSelect } from "../../../../components/ui/native-select";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { usePost } from "../../_lib/use-post";
import s from "../../_lib/console.module.css";

export function FollowForm({ id, on, assigned, staff, today, latest }: {
  id: string; on: string | null; assigned: { id: string; name: string } | null; staff: { id: string; name: string }[]; today: string; latest: string;
}) {
  const { busy, run, alert } = usePost();
  // Someone who left or changed role still holds it until another is chosen.
  const people = assigned && !staff.some((x) => x.id === assigned.id) ? [assigned, ...staff] : staff;
  return (
    <section className={s.section} aria-labelledby="pengajuan-lanjut">
      <div className={s.header}>
        <h2 id="pengajuan-lanjut" className={s.sectionTitle}>Tindak lanjut</h2>
        {on && on < today && <StatusBadge tone="danger">Terlambat</StatusBadge>}
      </div>
      <form
        method="post"
        className={s.fieldset}
        aria-labelledby="pengajuan-lanjut"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          run("demo-application-follow", { id, followUpOn: f.get("on") || null, assignedTo: f.get("who") || null, seenOn: on, seenBy: assigned?.id ?? null });
        }}
      >
        <div className={s.field}>
          <label className={s.label} htmlFor="lanjut-tanggal">Hubungi lagi pada</label>
          <FormDatePicker id="lanjut-tanggal" name="on" defaultValue={on ?? ""} min={on && on < today ? on : today} max={latest} />
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="lanjut-orang">Ditangani oleh</label>
          <NativeSelect id="lanjut-orang" name="who" defaultValue={assigned?.id ?? ""}>
            <option value="">Belum ditentukan</option>
            {people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </NativeSelect>
        </div>
        {alert}
        <div className={s.actions}><button type="submit" className={s.plain} aria-disabled={busy} aria-busy={busy}>Simpan Tindak Lanjut</button></div>
      </form>
    </section>
  );
}
