// Situs Klinik › Sambungan API (CLINIC-SITE.md 9.4, 0431): what a site builder may read from this clinic, the keys that stand, and a way to stop each one.
// Owner and Admin Pusat. While KlinikMu has not opened it, the page says so and offers the link that needs nobody.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormGuide, FormSection } from "../../../../components/templates/form-page";
import { buttonVariants } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { accessView, type AccessView } from "../../../../modules/public-api/keys";
import { type ApiKeyRow, dayText, KEY_STATE, KIND_LABEL, lastDay, MAX_KEYS, SCOPE_LABEL } from "../../../../modules/public-api/labels";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { loadSitus } from "../data";
import { SitusFrame, TITLE } from "../frame";
import { MakeKeyForm, WithdrawKey } from "./forms";

export const metadata: Metadata = { title: "Sambungan API" };
const day = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + offset * 86_400_000));

async function Body() {
  const d = await loadSitus();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || (d.role !== "owner" && d.role !== "admin_pusat")) return <PermissionState title={TITLE} object="Sambungan API" roles={["admin_pusat", "owner"]} role={d.role} />;
  const rc = await requestContext();
  if (rc.kind !== "ok") redirect("/masuk");
  const v = await withTenantContext(await appPool(), rc.active.context, (db) => accessView(db));
  const live = v.keys.filter((k) => k.state === "live"), past = v.keys.filter((k) => k.state !== "live");
  return (
    <SitusFrame d={d} part="sambungan-api" side={<Open />}>
      <Now v={v} live={live.length} published={d.view.site?.state === "published"} />
      {live.length > 0 && <Keys ctx={d.ctx} rows={live} />}
      {v.on && live.length < MAX_KEYS && <MakeKeyForm ctx={d.ctx} until={day(180)} min={day(1)} max={day(364)} />}
      {past.length > 0 && <Past rows={past} />}
    </SitusFrame>
  );
}

function Now({ v, live, published }: { v: AccessView; live: number; published: boolean }) {
  const text = !v.on ? "Untuk klinik yang situsnya dibuat pihak lain dan ingin menampilkan perawatan, harga, dan jam kosong dari KlinikMu. Minta KlinikMu membukanya bila diperlukan."
    : !published ? "Sudah dibuka, tetapi belum menjawab apa pun karena situs klinik belum terbit."
    : live === 0 ? "Sudah dibuka. Belum ada yang tersambung, karena belum ada kunci aktif."
    : `${live} kunci aktif bisa membaca data yang klinik terbitkan.`;
  return (
    <FormSection title="Sambungan API" stacked description={text} action={<StatusBadge tone={v.on ? "success" : "neutral"}>{v.on ? "Dibuka" : "Belum dibuka"}</StatusBadge>}>
      <div className="grid min-w-0 gap-3 [grid-column:1/-1]">
        {v.on
          ? <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{v.humanHosts.length > 0 ? `Membuat janji lewat API disiapkan untuk ${v.humanHosts.join(", ")}.` : "Membuat janji lewat API belum disiapkan. Membaca data sudah bisa."}</p>
          : (
            <>
              <p className="m-0 max-w-[65ch] text-sm">Cukup butuh tombol booking di situs lama? Pakai tautan booking, tanpa kunci dan tanpa menunggu.</p>
              <Link href="/situs/tautan" prefetch={false} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}>Buka Tautan Booking</Link>
            </>
          )}
      </div>
    </FormSection>
  );
}

function Facts({ k }: { k: ApiKeyRow }) {
  const rows: [string, string][] = [
    ["Izin", k.scopes.map((s) => SCOPE_LABEL[s]).join(", ")], ["Alamat", k.origins.join(", ")], ["Dibuat", `${dayText(k.createdAt)} oleh ${k.createdBy}`],
    ["Terakhir dipakai", k.lastUsedOn ? dayText(k.lastUsedOn) : "Belum pernah"],
    k.withdrawnAt ? ["Dicabut", `${dayText(k.withdrawnAt)}${k.byVendor ? ` oleh KlinikMu${k.note ? `: ${k.note}` : ""}` : ""}`] : [k.state === "ended" ? "Berakhir" : "Berlaku sampai", lastDay(k.expiresAt)],
  ];
  return (
    <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-3 text-sm">
      {rows.map(([t, x]) => <div key={t} className="grid min-w-0 content-start gap-0.5"><dt className="text-muted-foreground">{t}</dt><dd className="m-0 [overflow-wrap:anywhere]">{x}</dd></div>)}
    </dl>
  );
}
const Name = ({ k }: { k: ApiKeyRow }) => (
  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
    <div className="grid min-w-0 gap-0.5"><h3 className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{k.name}</h3><p className="m-0 text-sm text-muted-foreground">{KIND_LABEL[k.kind]}, diawali <span className="font-mono">{k.kind === "browser" ? "kmb_" : "kms_"}{k.hint}</span></p></div>
    <StatusBadge tone={KEY_STATE[k.state].tone}>{KEY_STATE[k.state].label}</StatusBadge>
  </div>
);

function Keys({ ctx, rows }: { ctx: RenderedContext; rows: ApiKeyRow[] }) {
  return (
    <FormSection title="Kunci aktif" stacked>
      <ul aria-label="Kunci aktif" className="m-0 grid min-w-0 list-none divide-y divide-border p-0 [grid-column:1/-1]">
        {rows.map((k) => <li key={k.id} data-key={k.id} className="grid min-w-0 gap-3 py-4 first:pt-0 last:pb-0"><Name k={k} /><Facts k={k} /><WithdrawKey ctx={ctx} id={k.id} name={k.name} /></li>)}
      </ul>
    </FormSection>
  );
}
function Past({ rows }: { rows: ApiKeyRow[] }) {
  return (
    <Disclosure summary="Kunci yang tidak berlaku lagi" count={rows.length}>
      <FormSection title="Kunci yang tidak berlaku lagi" stacked>
        <ul aria-label="Kunci yang tidak berlaku lagi" className="m-0 grid min-w-0 list-none divide-y divide-border p-0 [grid-column:1/-1]">
          {rows.map((k) => <li key={k.id} data-key={k.id} className="grid min-w-0 gap-3 py-4 first:pt-0 last:pb-0"><Name k={k} /><Facts k={k} /></li>)}
        </ul>
      </FormSection>
    </Disclosure>
  );
}

// What leaves the clinic, and what never does: the Owner decides with this list.
function Open() {
  return (
    <>
      <FormGuide title="Yang bisa dibaca" items={["Nama, logo, dan alamat klinik.", "Cabang yang tampil, jam buka, dan hari tutupnya.", "Perawatan yang terbit, dengan harga hanya bila klinik menampilkannya.", "Dokter yang sudah setuju ditampilkan.", "Jam kosong untuk booking online."]} />
      <FormGuide title="Yang tidak pernah dibuka" items={["Data dan rekam medis pasien.", "Daftar janji. Situs lain hanya bisa mengajukan janji, dan pasien memastikannya dengan kode WhatsApp.", "Data staf, stok, keuangan, dan harga yang belum terbit."]} />
    </>
  );
}

export default function SambunganApiPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body /></Suspense>
    </main>
  );
}
