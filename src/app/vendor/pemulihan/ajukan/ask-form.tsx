"use client";
// The evidence of one identity check. No picture and no number of the identity card is asked for or stored.
import Link from "next/link";
import { FormFoot, FormRow, FormSection } from "../../../../components/templates/form-page";
import { Button, buttonVariants } from "../../../../components/ui/button";
import { NativeSelect } from "../../../../components/ui/native-select";
import { Textarea } from "../../../../components/ui/textarea";
import { MET, REACHED } from "../../../../modules/vendor/recovery/labels";
import { usePost } from "../../_lib/use-post";

export function AskForm({ request, clinic, team, people, picked }: { request: string | null; clinic: string | null; team: boolean; people: { id: string; name: string }[]; picked?: string }) {
  const { busy, run, alert } = usePost();
  const only = people.length === 1 ? people[0] : null;
  return (
    <form
      method="post"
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
      <FormSection
        title="Pemeriksaan identitas"
        foot={(
          <FormFoot>
            <Link prefetch={false} className={`${buttonVariants({ variant: "outline" })} no-underline`} href="/vendor/pemulihan">Batal</Link>
            <Button type="submit" aria-disabled={busy} aria-busy={busy}>{busy ? "Mengirim…" : "Ajukan ke Pemilik Platform"}</Button>
          </FormFoot>
        )}
      >
        {only ? (
          <FormRow label={clinic ? "Owner" : "Orang"}>
            <strong className="text-sm [overflow-wrap:anywhere]">{only.name}</strong>
            <input type="hidden" name="person" value={only.id} />
          </FormRow>
        ) : (
          <FormRow label={clinic ? "Owner" : "Orang"} htmlFor="person">
            <NativeSelect id="person" name="person" defaultValue={picked ?? ""} required>
              <option value="" disabled>Pilih orangnya</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
          </FormRow>
        )}
        <FormRow label="Dihubungi lewat" htmlFor="reached">
          <NativeSelect id="reached" name="reached" defaultValue="" required>
            <option value="" disabled>Pilih</option>
            {Object.entries(REACHED).map(([k, w]) => <option key={k} value={k}>{w}</option>)}
          </NativeSelect>
        </FormRow>
        <FormRow label="Wajah dan KTP dilihat lewat" htmlFor="met">
          <NativeSelect id="met" name="met" defaultValue="" required>
            <option value="" disabled>Pilih</option>
            {Object.entries(MET).map(([k, w]) => <option key={k} value={k}>{w}</option>)}
          </NativeSelect>
        </FormRow>
        <FormRow label="Kecocokan nama">
          <label className="flex min-h-[var(--target)] cursor-pointer items-center gap-2 text-sm text-foreground">
            <input type="checkbox" className="size-4 shrink-0 accent-primary" name="nameOk" value="ya" required />
            <span className="min-w-0">Nama di KTP sama dengan nama di {team ? "data tim" : "kontrak"}</span>
          </label>
        </FormRow>
        <FormRow label="Catatan pemeriksaan" htmlFor="note" help={<span id="note-h">Jangan tulis nomor KTP, kata sandi, atau kode.</span>}>
          <Textarea id="note" name="note" rows={3} minLength={10} maxLength={300} placeholder="Contoh: Ditelepon balik ke nomor di kontrak, lalu panggilan video" required aria-describedby="note-h" />
        </FormRow>
        {alert && <div>{alert}</div>}
      </FormSection>
    </form>
  );
}
