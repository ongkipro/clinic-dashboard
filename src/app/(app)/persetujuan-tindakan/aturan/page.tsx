// Aturan Persetujuan (0271, 0335): the responsible doctor reads both texts, completes the services that lack a line, and switches them on from a date with own name; and opens
// body photos to BC. Everything is off until a date is set here.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormSection } from "../../../../components/templates/form-page";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { type ConsentRule, consentRules } from "../../../../modules/clinical/consent/rules";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { date } from "../../pelimpahan/labels";
import { RuleForm } from "./forms";

const TITLE = "Aturan Persetujuan";
export const metadata: Metadata = { title: TITLE };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
// shown whole: the head of the clinic reads it before it is used
const paper = "m-0 min-w-0 max-w-[72ch] rounded-md border border-border bg-background p-[16px] font-[inherit] text-sm whitespace-pre-wrap [overflow-wrap:anywhere]";

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (c?.actingRole !== "facility_head") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "aturan persetujuan", page: "/persetujuan-tindakan/aturan", role: c?.actingRole }} />;
  const o = await withTenantContext(await appPool(), c, (db) => consentRules(db));
  const ctx = renderedContext(c);
  const badge = (k: ConsentRule) => {
    const r = o.rules[k];
    return <StatusBadge tone={r.on ? "success" : r.from ? "warning" : "neutral"}>{r.on ? `Berlaku sejak ${date(r.from!)}` : r.from ? `Mulai ${date(r.from)}` : k === "bc_body_photos" ? "Foto wajah saja" : "Belum dipakai"}</StatusBadge>;
  };
  const last = (k: ConsentRule) => o.rules[k].set_by && <p className={muted}>{`Terakhir diubah ${o.rules[k].set_by}: ${o.rules[k].reason}${o.rules[k].responsible ? `. Dibaca ${o.rules[k].responsible}, ${date(o.rules[k].responsible_on!)}` : ""}${o.rules[k].read_by ? `. Ahli hukum ${o.rules[k].read_by}${o.rules[k].read_on ? `, ${date(o.rules[k].read_on!)}` : ""}` : ""}`}</p>;
  return (
    <ListPage as="section" title={TITLE} subtitle="Teks persetujuan yang baru, dan siapa yang melihat foto badan." state={{ kind: "rows" }}>
      <FormSection stacked title="Teks persetujuan baru" action={<RuleForm ctx={ctx} rule="text" today={o.today} r={o.rules.text} />}
        description="Berisi alasan tindakan, risikonya, pilihan lain, akibat bila tidak dilakukan, perkiraan biaya, serta produk dan area. Sejak dipakai, tanda tangan untuk suntikan, benang, jarum, peeling, dan laser menunggu dokter mengonfirmasi penjelasannya.">
        <div className="justify-self-start">{badge("text")}</div>
        {last("text")}
        <p className={muted}>{o.rules.text.on ? "Persetujuan lama tetap memakai teks saat ditandatangani." : "Teks di bawah usulan aplikasi menurut UU 17/2023 Pasal 293 dan Permenkes 290/2008, belum diperiksa dokter atau ahli hukum. Baca, lengkapi teks tiap layanan, lalu pakai atas nama Anda."}</p>
        {/* two documents beside each other where both keep a reading measure */}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-2">
          {[["Contoh teks persetujuan", o.text], ["Contoh teks penarikan", o.withdrawal]].map(([label, text]) => (
            <div key={label} className="grid min-w-0 gap-2">
              <h3 className="m-0 text-sm font-semibold">{label}</h3>
              <pre tabIndex={0} aria-label={label} className={paper}>{text}</pre>
            </div>
          ))}
        </div>
      </FormSection>
      <FormSection stacked title="Layanan tanpa teks persetujuan sendiri" description={`Risikonya berbeda untuk tiap tindakan.${o.without_text.length > 0 ? " Layanan ini masih mencetak kalimat umum." : ""}`}>
        {o.without_text.length === 0 ? <p className={muted}>Semua layanan suntikan, benang, jarum, peeling, dan laser sudah punya teksnya sendiri.</p> : (
          <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
            {o.without_text.map((x) => <li key={x.item_id}><Link href={`/layanan/${x.item_id}`} className="inline-flex min-h-[var(--target)] items-center text-sm font-medium text-foreground underline underline-offset-4 [overflow-wrap:anywhere]">{x.name}</Link></li>)}
          </ul>
        )}
      </FormSection>
      {o.incomplete.length > 0 && (
        <FormSection stacked title="Teks layanan yang belum lengkap" description={`${o.incomplete.length} layanan. Undang-undang meminta alasan tindakan, risiko pilihan lain, dan akibat bila tidak dilakukan. Tambahkan barisnya di halaman Layanan.`}>
          <ul className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-x-8 p-0 @t3/page:grid-cols-2">
            {o.incomplete.map((x) => (
              <li key={x.item_id} className="grid min-w-0 gap-0.5 border-t border-border py-2">
                <Link href={`/layanan/${x.item_id}`} className="inline-flex min-h-[var(--target)] items-center text-sm font-medium text-foreground underline underline-offset-4 [overflow-wrap:anywhere]">{x.name}</Link>
                <span className={muted}>{`Belum menyebut: ${x.missing.join(", ")}`}</span>
              </li>
            ))}
          </ul>
        </FormSection>
      )}
      <FormSection stacked title="Foto badan untuk BC" action={<RuleForm ctx={ctx} rule="bc_body_photos" today={o.today} r={o.rules.bc_body_photos} />}
        description="BC melihat dan mengambil foto wajah saja sampai Anda membukanya. Foto area pribadi tetap hanya untuk dokter yang menangani dan Penanggung Jawab Klinik.">
        <div className="justify-self-start">{badge("bc_body_photos")}</div>
        {last("bc_body_photos")}
      </FormSection>
    </ListPage>
  );
}

export default function AturanPersetujuanPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} label="Memuat aturan persetujuan" /></>}><Body /></Suspense>
    </main>
  );
}
