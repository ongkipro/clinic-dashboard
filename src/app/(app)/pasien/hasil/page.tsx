// Boleh Ditunjukkan (/pasien/hasil, CF-11): the before and after pictures patients agreed to, by treatment and without a name, to show another patient during the talk; and
// above them what still hangs somewhere although its consent is over. BC and doctor, every branch of the clinic.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { ListPage } from "../../../../components/templates/templates";
import { withTenantContext } from "../../../../db/rls/context";
import { shortDay } from "../../../../modules/clinical/plans/words";
import { RESULT_READERS, resultsShown } from "../../../../modules/clinical/results/results";
import { byTreatment, CLOSED, PLACES } from "../../../../modules/clinical/results/words";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { NoBranch } from "../../ruang/no-branch";
import { DownForm, TakeForm } from "./forms";
import { ResultImage } from "./image";

export const metadata: Metadata = { title: "Hasil Perawatan", robots: { index: false, follow: false } };
const HEAD = { title: "Hasil Perawatan", subtitle: "Gambar sebelum dan sesudah yang boleh ditunjukkan ke pasien lain. Nama pasien tidak ditampilkan." };

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !RESULT_READERS.includes(c.actingRole)) return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "hasil perawatan", page: "/pasien/hasil", role: c?.actingRole }} />;
  if (!c.activeBranchId) return <NoBranch title={HEAD.title} />;
  const d = await withTenantContext(await appPool(), c, (db) => resultsShown(db));
  const ctx = renderedContext(c);
  const groups = byTreatment(d.open);
  if (groups.length === 0 && d.down.length === 0) return <ListPage as="section" {...HEAD} state={{ kind: "empty", message: "Belum ada gambar yang boleh ditunjukkan. Buat dari dua foto pasien di Profil Pasien, bagian Foto & Dokumen.", action: "Buka Daftar Pasien", actionHref: "/pasien" }} />;
  return (
    <ListPage as="section" {...HEAD} state={{ kind: "rows" }}>
      <div className="grid min-w-0 gap-4">
        {d.down.length > 0 && (
          <SectionCard id="turunkan" title="Perlu diturunkan" description="Izinnya sudah berakhir atau dicabut. Turunkan gambarnya dari tempat ini paling lambat 3 x 24 jam, lalu catat.">
            <ul aria-label="Gambar yang perlu diturunkan" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
              {d.down.map((x) => (
                <li key={x.use_id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <p className="m-0 min-w-0 flex-[1_1_16rem] text-sm [overflow-wrap:anywhere]"><span className="block font-medium">{`${PLACES[x.place]}: ${x.note}`}</span>
                    <span className="block text-muted-foreground">{`${x.treatment}, diunduh ${shortDay(x.on)}. ${CLOSED[x.closed]}.`}</span>
                    <Link href={`/pasien/${x.patient_id}/hasil`} prefetch={false} className="inline-flex min-h-[var(--target)] items-center text-primary">Lihat gambar pasien</Link></p>
                  <DownForm ctx={ctx} use={x.use_id} name={`${PLACES[x.place]}, ${x.note}`} from="list" />
                </li>
              ))}
            </ul>
          </SectionCard>
        )}
        {groups.length === 0 && <p className="m-0 text-sm text-muted-foreground">Belum ada gambar lain yang boleh ditunjukkan.</p>}
        {groups.map((g) => (
          <SectionCard key={g.id} id={`t-${g.id}`} title={g.name} description={g.pictures.length === 1 ? "1 gambar" : `${g.pictures.length} gambar`}>
            <ul aria-label={`Hasil ${g.name}`} className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] items-start gap-4 p-0">
              {g.pictures.map((p) => {
                const when = `${shortDay(p.before_on)} dan ${shortDay(p.after_on)}`;
                return (
                  <li key={p.id} className="grid min-w-0 content-start gap-2">
                    <ResultImage id={p.id} width={p.width} height={p.height} label={`Sebelum dan sesudah ${g.name}, ${when}`} />
                    <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{`Izin sampai ${shortDay(p.ends_on)}. ${p.places.length ? `Boleh juga di: ${p.places.map((x) => PLACES[x]).join(", ")}.` : "Hanya ditunjukkan di klinik."}`}</p>
                    {p.places.length > 0 && d.download && <TakeForm ctx={ctx} id={p.id} places={p.places} name={`${g.name}, ${when}`} />}
                  </li>
                );
              })}
            </ul>
          </SectionCard>
        ))}
        {!d.download && d.open.some((p) => p.places.length > 0) && <p className="m-0 text-sm text-muted-foreground">Unduhan untuk publikasi belum dibuka. Owner membukanya di Pengaturan, bagian Klinis.</p>}
      </div>
    </ListPage>
  );
}
export default function HasilPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" {...HEAD} state={{ kind: "loading" }} />}><Body /></Suspense>
    </main>
  );
}
