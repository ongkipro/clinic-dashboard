"use client";
// The evidence of one identity check. No picture and no number of the identity card is asked for or stored.
import Link from "next/link";
import { NativeSelect } from "../../../../components/ui/native-select";
import { MET, REACHED } from "../../../../modules/vendor/recovery/labels";
import { usePost } from "../../_lib/use-post";
import s from "../../_lib/console.module.css";

export function AskForm({ request, clinic, team, people, picked }: { request: string | null; clinic: string | null; team: boolean; people: { id: string; name: string }[]; picked?: string }) {
  const { busy, run, alert } = usePost();
  const only = people.length === 1 ? people[0] : null;
  return (
    <form
      method="post"
      className={s.form}
      aria-label="Pemeriksaan identitas"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const v = (k: string) => String(f.get(k) ?? "").trim();
        run("recovery-ask", {
          requestId: request, tenantId: clinic, staffId: request || team ? null : v("person"), vendorStaffId: team ? v("person") : null,
          reached: v("reached"), met: v("met"), nameOk: f.get("nameOk") === "ya", note: v("note"),
        }, () => window.location.replace("/vendor/pemulihan"));
      }}
    >
      {only ? (
        <div className={s.field}>
          <span className={s.label}>{clinic ? "Owner" : "Orang"}</span>
          <p className={`${s.boxText} @min-[50rem]/console:pt-2!`}><strong>{only.name}</strong></p>
          <input type="hidden" name="person" value={only.id} />
        </div>
      ) : (
        <div className={s.field}>
          <label className={s.label} htmlFor="person">{clinic ? "Owner" : "Orang"}</label>
          <NativeSelect id="person" name="person" defaultValue={picked ?? ""} required>
            <option value="" disabled>Pilih orangnya</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
        </div>
      )}
      <div className={s.row2}>
        <div className={s.field}>
          <label className={s.label} htmlFor="reached">Dihubungi lewat</label>
          <NativeSelect id="reached" name="reached" defaultValue="" required>
            <option value="" disabled>Pilih</option>
            {Object.entries(REACHED).map(([k, w]) => <option key={k} value={k}>{w}</option>)}
          </NativeSelect>
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="met">Wajah dan KTP dilihat lewat</label>
          <NativeSelect id="met" name="met" defaultValue="" required>
            <option value="" disabled>Pilih</option>
            {Object.entries(MET).map(([k, w]) => <option key={k} value={k}>{w}</option>)}
          </NativeSelect>
        </div>
      </div>
      <label className={`${s.check} @min-[50rem]/console:pl-[calc(17rem+24px)]!`}>
        <input type="checkbox" name="nameOk" value="ya" required /> Nama di KTP sama dengan nama di {team ? "data tim" : "kontrak"}
      </label>
      <div className={s.field}>
        <label className={s.label} htmlFor="note">Catatan pemeriksaan</label>
        <textarea className={s.input} id="note" name="note" rows={3} minLength={10} maxLength={300} placeholder="Contoh: Ditelepon balik ke nomor di kontrak, lalu panggilan video" required />
        <p className={s.help}>Jangan tulis nomor KTP, kata sandi, atau kode.</p>
      </div>
      {alert}
      <div className={s.actions}>
        <Link prefetch={false} className={s.plain} href="/vendor/pemulihan">Batal</Link>
        <button type="submit" className={s.primary} aria-disabled={busy}>{busy ? "Mengirim…" : "Ajukan ke Pemilik Platform"}</button>
      </div>
    </form>
  );
}
