// Perkembangan (/pasien/[id]/perkembangan, CF-8): photos of one view by date with what was done between them, what the doctors measured as a line per field, and
// every day with a treatment, product, evaluation or skin note. No score is made. The database leaves figures and evaluations out for a BC.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { ChartCard } from "../../../../../components/dashboard/chart-card";
import { CardNote, SectionCard } from "../../../../../components/dashboard/section-card";
import { TrendChart } from "../../../../../components/dashboard/trend-chart";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { UUID } from "../../../../../lib/form";
import { listMedia } from "../../../../../modules/clinical/media/media";
import { shortDay } from "../../../../../modules/clinical/plans/words";
import { PROGRESS_READERS } from "../../../../../modules/clinical/progress/progress";
import { between, happened, type Progress, RESULT, type Series, seriesOf } from "../../../../../modules/clinical/progress/words";
import { requestContext } from "../../../../../modules/org/context/store";
import { todayAt } from "../../../branch-time";
import { CHIP_LABEL } from "../../../pendampingan/labels";
import { isPhoto, MOMENT_LABEL, type Photo, viewsOf } from "../../../pemeriksaan/_media/labels";
import { Img } from "../../../pemeriksaan/_media/photos";
import { TEMPLATE_FIELDS, TEMPLATE_LABEL } from "../../../pemeriksaan/labels";
import { ownRead } from "../../../pemeriksaan/own-read";
import { loadProgress } from "../perkembangan-part";

export const metadata: Metadata = { title: "Perkembangan", robots: { index: false, follow: false } };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ sudut?: string | string[] }> };
const PHOTOS = 12; // the newest of one view; the older ones stand in Foto & Dokumen
const small = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

function Photos({ patient, photos, view, p }: { patient: string; photos: Photo[] | null; view: string; p: Progress }) {
  if (!photos) return <SectionCard id="foto" title="Foto"><CardNote>Foto belum dapat ditampilkan. Muat ulang halaman.</CardNote></SectionCard>;
  const views = viewsOf(photos);
  if (views.length === 0) return <SectionCard id="foto" title="Foto"><CardNote>Belum ada foto yang dapat Anda buka. Foto diambil saat pasien berkunjung.</CardNote></SectionCard>;
  const now = views.find((v) => v.id === view) ?? views[0];
  const run = now.photos.slice(-PHOTOS);
  const on = (x: Photo) => todayAt(p.timezone, new Date(x.taken_at));
  return (
    <SectionCard id="foto" title={`Foto ${now.label}`} description={now.photos.length === 1 ? "Baru satu foto dari sudut ini. Perbandingan tampil setelah foto berikutnya." : now.photos.length > PHOTOS ? `${PHOTOS} foto terbaru dari ${now.photos.length}, dari yang lama ke yang baru` : "Dari yang lama ke yang baru"} link={{ label: "Bandingkan", href: `/pasien/${patient}?bagian=foto` }}>
      {views.length > 1 && (
        <nav aria-label="Sudut foto" className="flex min-w-0 flex-wrap gap-2">
          {views.map((v) => <Link key={v.id} href={`/pasien/${patient}/perkembangan?sudut=${encodeURIComponent(v.id)}`} prefetch={false} scroll={false} aria-current={v.id === now.id ? "page" : undefined} className="inline-flex min-h-[var(--target)] items-center rounded-full border border-border px-3 text-sm text-foreground no-underline aria-[current]:border-primary aria-[current]:font-semibold aria-[current]:text-primary">{`${v.label} (${v.photos.length})`}</Link>)}
        </nav>
      )}
      <ol aria-label={`Foto ${now.label}`} className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] items-start gap-4 p-0">
        {run.map((x, i) => {
          const since = i === 0 ? [] : between(p, on(run[i - 1]), on(x));
          return (
            <li key={x.id} className="grid min-w-0 content-start gap-1">
              <Img id={x.id} width={x.thumb_width ?? x.width} height={x.thumb_height ?? x.height} thumb={!!x.thumb_width} label={`Foto ${now.label} ${shortDay(on(x))}`} href={{ url: `/pasien/foto/${x.id}`, label: `Buka foto ${shortDay(on(x))} ukuran penuh` }} />
              <p className="m-0 text-sm font-medium">{shortDay(on(x))}</p>
              {x.moment && <p className={small}>{[MOMENT_LABEL[x.moment], x.treatment].filter(Boolean).join(" ")}</p>}
              {since.length > 0 && <p className={small}>{`Sejak foto sebelumnya: ${since.join(", ")}`}</p>}
            </li>
          );
        })}
      </ol>
    </SectionCard>
  );
}

const short = (day: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
const num = (v: number | string) => (typeof v === "number" ? v.toLocaleString("id-ID") : v);
const charted = (s: Series) => s.kind === "number" && s.points.length > 1;
function Figures({ list }: { list: Series[] }) {
  if (list.length === 0) return <SectionCard id="angka" title="Angka pemeriksaan"><CardNote>Belum ada angka di pemeriksaan yang ditandatangani. Isi templat pemeriksaan supaya perubahannya terlihat di sini.</CardNote></SectionCard>;
  const lines = list.filter(charted);
  const rest = list.filter((s) => !lines.includes(s));
  return (
    <>
      {lines.length > 0 && (
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-4">
          {lines.map((s) => {
            const [a, b] = [s.points[0], s.points[s.points.length - 1]];
            const says = `${s.label}: ${num(a.value)} menjadi ${num(b.value)}`;
            const series = [{ key: "v", label: s.label, color: 1 }] as const;
            return (
              <ChartCard key={s.id} id={s.id.replace(".", "-")} title={says} description={`${TEMPLATE_LABEL[s.template] ?? s.template}, ${shortDay(a.on)} sampai ${shortDay(b.on)}`} series={series}
                table={{ caption: s.label, columns: [{ id: "d", label: "Tanggal" }, { id: "v", label: "Angka", numeric: true }, { id: "o", label: "Dokter" }], rows: s.points.map((x) => ({ key: x.id, cells: { d: shortDay(x.on), v: num(x.value), o: x.doctor } })) }}>
                <TrendChart series={series} format="jumlah" label={says} data={s.points.map((x) => ({ label: short(x.on), v: x.value }))} />
              </ChartCard>
            );
          })}
        </div>
      )}
      {rest.length > 0 && (
        <SectionCard id="angka-lain" title={lines.length > 0 ? "Hasil pemeriksaan lain" : "Hasil pemeriksaan"} description="Garis tampil setelah angka yang sama dicatat dua kali.">
          <dl className="m-0 grid min-w-0 gap-3 text-sm">
            {rest.map((s) => (
              <div key={s.id} className="grid min-w-0 gap-0.5"><dt className="font-medium">{`${s.label} (${TEMPLATE_LABEL[s.template] ?? s.template})`}</dt>
                <dd className="m-0 text-muted-foreground [overflow-wrap:anywhere]">{s.points.map((x) => `${num(x.value)} pada ${shortDay(x.on)}`).join(", ")}</dd></div>
            ))}
          </dl>
        </SectionCard>
      )}
    </>
  );
}

function Days({ p }: { p: Progress }) {
  const days = happened(p, (c) => CHIP_LABEL[c] ?? c);
  return (
    <SectionCard id="perjalanan" title="Perjalanan" description="Tindakan, produk rumah dan catatan, yang terbaru di atas">
      {days.length === 0 ? <CardNote>Belum ada tindakan atau produk yang tercatat.</CardNote> : (
        <ol aria-label="Perjalanan pasien" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {days.map((d) => (
            <li key={d.on} className="grid min-w-0 gap-1 py-3 text-sm first:pt-0 last:pb-0 [overflow-wrap:anywhere]">
              <h3 className="m-0 text-sm font-semibold">{shortDay(d.on)}</h3>
              {d.treatments.length > 0 && <p className="m-0">{`Tindakan: ${d.treatments.join(", ")}`}</p>}
              {d.products.length > 0 && <p className="m-0">{`Produk dibawa pulang: ${d.products.join(", ")}`}</p>}
              {d.skin.length > 0 && <p className="m-0 text-muted-foreground">{`Catatan kulit Beauty Consultant: ${d.skin.join(", ")}`}</p>}
              {d.evaluations.map((e) => <p key={e.id} className="m-0"><span className="font-medium">{`${RESULT[e.result]}, ${e.title} tahap ${e.stage}`}</span>{`. ${e.next_step} (${e.doctor})`}</p>)}
            </li>
          ))}
        </ol>
      )}
    </SectionCard>
  );
}

async function Body({ params, searchParams }: Props) {
  const [{ id }, { sudut }] = await Promise.all([params, searchParams]);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const role = rc.kind === "ok" ? rc.active.context.actingRole : undefined;
  if (!role || !PROGRESS_READERS.includes(role)) return <PermissionState title="Perkembangan" object="perkembangan pasien" roles={[...PROGRESS_READERS] as Role[]} role={role} />;
  const p = UUID.test(id) ? await loadProgress(id) : null;
  if (!p) notFound();
  const media = await ownRead("progress-photos", (db) => listMedia(db, id)), photos = media && media.filter(isPhoto);
  const figures = p.exams && seriesOf(p.exams, TEMPLATE_FIELDS);
  if (photos && viewsOf(photos).length === 0 && !figures?.length && happened(p, (x) => x).length === 0) return (
    <ListPage as="section" title="Perkembangan" subtitle={`${p.patient.name}, ${p.patient.mrn}`} back={{ label: "Profil Pasien", href: `/pasien/${id}` }}
      state={{ kind: "empty", message: "Belum ada foto, angka pemeriksaan, atau tindakan pasien ini.", action: "Buka Profil Pasien", actionHref: `/pasien/${id}` }} />
  );
  return (
    <ListPage as="section" title="Perkembangan" subtitle={`${p.patient.name}, ${p.patient.mrn}`} back={{ label: "Profil Pasien", href: `/pasien/${id}` }} state={{ kind: "rows" }}>
      <div className="@container grid min-w-0 gap-4">
        {p.elsewhere && <p role="note" className="m-0 text-sm text-muted-foreground">Pasien juga pernah datang ke cabang lain. Catatannya tampil di sini saat ia sedang berkunjung ke cabang ini.</p>}
        {/* two cards of a line each stand beside each other; photos and charts take the row */}
        <div className={cn("grid min-w-0 gap-4", figures && !viewsOf(photos ?? []).length && !figures.some(charted) && "@t3/page:grid-cols-2")}>
          <Photos patient={id} photos={photos} view={typeof sudut === "string" ? sudut : ""} p={p} />
          {figures && <Figures list={figures} />}
        </div>
        <Days p={p} />
      </div>
    </ListPage>
  );
}

export default function PerkembanganPage(p: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Perkembangan" back={{ label: "Daftar Pasien", href: "/pasien" }} /><LoadingList rows={4} /></>}><Body {...p} /></Suspense>
    </main>
  );
}
