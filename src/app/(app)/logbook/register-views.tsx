// What stands above the entries on the tabs Limbah B3, Kit Darurat and Suhu Penyimpanan (0227; CLINICAL-30, STOCK-24): stored waste and its last
// day, the state of the emergency kit with its list, and the places whose temperature is read. A late or open kit warns; nothing here blocks work.
import { cn } from "cn";
import { Printer } from "lucide-react";
import Link from "next/link";
import { FormSection } from "../../../components/templates/form-page";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { buttonVariants } from "../../../components/ui/button";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Entry, LogbookOverview, StoredWaste, TemperaturePlace } from "../../../modules/safety/safety";
import { date, degrees, grams, KIT_PROBLEM, limits, PLACE_KIND, SLOT, STORAGE, WASTE } from "./labels";
import { KitDecisionForm, KitListForm, PlaceForm } from "./register-forms";

const muted = "m-0 text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]";
type Form = { ctx: RenderedContext; branch: string; today: string };

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="grid min-w-0 content-start gap-0.5"><dt className={muted}>{label}</dt><dd className="m-0 text-sm [overflow-wrap:anywhere]">{children}</dd></div>
);

const soon = (x: StoredWaste, today: string) => (Date.parse(x.store_until) - Date.parse(today)) / 86_400_000;
const Limit = ({ x, today }: { x: StoredWaste; today: string }) => {
  const left = soon(x, today);
  return left < 0 ? <StatusBadge tone="danger">Lewat batas simpan</StatusBadge> : left <= 1 ? <StatusBadge tone="warning">Segera diserahkan</StatusBadge> : null;
};
export function StoredSection({ stored, today }: { stored: StoredWaste[]; today: string }) {
  if (stored.length === 0) return null;
  return (
    <FormSection stacked title="Limbah yang masih disimpan" description="Serahkan ke pengangkut berizin sebelum batas simpan. Batas ini masih menunggu konfirmasi dinas lingkungan hidup.">
      <TableOrRows label="Limbah yang masih disimpan" rows={stored} rowKey={(x) => x.id} columns={[
        { id: "limbah", label: "Limbah", cell: (x) => <ItemCell name={`${WASTE[x.category]} · ${grams(x.grams)}`} code={STORAGE[x.storage]} /> },
        { id: "sejak", label: "Disimpan sejak", cell: (x) => <span className="whitespace-nowrap">{date(x.stored_on)}</span> },
        { id: "batas", label: "Batas simpan", cell: (x) => <span className="flex min-w-0 flex-wrap items-center gap-2"><span className="whitespace-nowrap">{date(x.store_until)}</span><Limit x={x} today={today} /></span> },
      ]} row={(x) => <WorkRow key={x.id} name={`${WASTE[x.category]} · ${grams(x.grams)}`} badge={<Limit x={x} today={today} />} detail={`Disimpan ${date(x.stored_on)}, batas ${date(x.store_until)}`} />} />
    </FormSection>
  );
}

export function KitSection({ o, common }: { o: LogbookOverview; common: Form }) {
  const k = o.kit;
  return (
    <FormSection stacked title="Kit darurat cabang ini" action={<div className="flex min-w-0 flex-wrap gap-2">{o.can_place && <KitListForm {...common} list={o.kit_list} />}<Link href={`/logbook/kartu-reaksi?cabang=${common.branch}`} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}><Printer aria-hidden="true" />Kartu Bila Terjadi Reaksi</Link></div>}
      description="Diperiksa sebulan sekali, juga setelah dibuka. Kit yang terlambat diperiksa memberi peringatan dan tidak menghentikan pelayanan.">
      <div className="grid min-w-0 gap-4">
        <div className="flex min-w-0 flex-wrap gap-2">
          {!k.checked ? <StatusBadge tone="neutral">Belum pernah diperiksa</StatusBadge>
            : k.problems.length === 0 ? <StatusBadge tone="success">Siap dipakai</StatusBadge>
            : k.problems.map((x) => <StatusBadge key={x} tone={x === "late" ? "warning" : "danger"}>{KIT_PROBLEM[x]}</StatusBadge>)}
        </div>
        <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-4">
          {k.checked && <Fact label="Terakhir diperiksa">{date(k.checked_on!)}</Fact>}
          {k.checked && <Fact label="Pemeriksaan berikutnya">{date(k.due_on!)}</Fact>}
          {k.nearest_expiry && <Fact label="Kedaluwarsa terdekat">{date(k.nearest_expiry)}</Fact>}
          {k.decision && <Fact label="Keputusan hari ini">{`${k.decision.continue ? "Tindakan suntik dan laser tetap berjalan" : "Tindakan suntik dan laser ditunda"}. ${k.decision.note} (${k.decision.name})`}</Fact>}
          <Fact label="Tempat kit">{o.kit_list?.place ?? "Belum diisi"}</Fact>
          <Fact label="Isi kit"><span className="whitespace-pre-wrap">{o.kit_list?.contents ?? "Belum diisi. Dokter penanggung jawab dan apoteker menentukan isinya."}</span></Fact>
        </dl>
        {o.can_decide && k.checked && k.problems.length > 0 && !k.decision && (
          <div className="grid min-w-0 justify-items-start gap-2">
            <p className="m-0 text-sm">Putuskan apakah tindakan suntik dan laser hari ini tetap berjalan.</p>
            <KitDecisionForm {...common} />
          </div>
        )}
      </div>
    </FormSection>
  );
}

// `today`'s readings are looked for on the newest page of entries: 50 entries hold a day of 25 places.
export function PlaceSection({ o, common }: { o: LogbookOverview; common: Form }) {
  const readings = (x: TemperaturePlace) => o.entries.filter((e) => e.place_id === x.id && e.performed_on.slice(0, 10) === o.today && !e.corrected);
  const state = (x: TemperaturePlace) => (
    <span className="flex min-w-0 flex-wrap gap-1">
      {!x.active ? <StatusBadge tone="neutral">Tidak dipakai lagi</StatusBadge> : Object.entries(SLOT).map(([k, label]) => {
        const e = readings(x).find((r) => r.slot === k);
        return <StatusBadge key={k} tone={!e ? "neutral" : e.out_of_range ? "danger" : "success"}>{e ? `${label} ${degrees(e.temp_now!)}` : `${label} belum dicatat`}</StatusBadge>;
      })}
    </span>
  );
  const warm = o.places.filter((x) => x.active && readings(x).some((e) => e.out_of_range));
  return (
    <FormSection stacked title="Tempat penyimpanan" description="Suhu dicatat dua kali sehari, pagi dan sore, dengan termometer yang dikalibrasi tiap tahun."
      action={(
        <div className="flex min-w-0 flex-wrap gap-2">
          <Link href={`/logbook/kartu-suhu?cabang=${common.branch}`} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}><Printer aria-hidden="true" />Kartu suhu kosong</Link>
          {o.can_place && <PlaceForm {...common} />}
        </div>
      )}>
      {warm.length > 0 && (
        <p role="status" className="m-0 text-sm font-medium text-warning [overflow-wrap:anywhere]">{`Suhu ${warm.map((x) => x.name).join(", ")} di luar batas hari ini. Jangan pakai dulu isinya: `}
          {common.ctx.r === "pharmacist" ? <><Link href={warm.some((x) => x.kind === "fridge") ? "/stok/item?tampil=dingin" : "/stok/item"} className="text-primary no-underline hover:underline">buka itemnya di Master Item</Link>, tekan Suhu Menyimpang pada batch yang terkena, lalu putuskan masih layak atau dimusnahkan.</> : "beri tahu apoteker, yang memutuskan batchnya masih layak atau dimusnahkan."}
        </p>
      )}
      {o.places.length === 0 ? <p className={muted}>{o.can_place ? "Belum ada tempat penyimpanan. Tambahkan kulkas atau ruang obat lebih dulu." : "Belum ada tempat penyimpanan. Apoteker atau Penanggung Jawab Klinik menambahkannya."}</p> : (
        <TableOrRows label="Tempat penyimpanan" rows={o.places} rowKey={(x) => x.id} columns={[
          { id: "tempat", label: "Tempat", cell: (x) => <ItemCell name={x.name} code={PLACE_KIND[x.kind]} /> },
          { id: "batas", label: "Batas suhu", cell: (x) => limits(x.low, x.high) },
          { id: "hari-ini", label: "Hari ini", cell: state },
          ...(o.can_place ? [{ id: "aksi", label: "Tindakan", cell: (x: TemperaturePlace) => <PlaceForm {...common} place={x} /> }] : []),
        ]} row={(x) => <WorkRow key={x.id} name={x.name} detail={`${PLACE_KIND[x.kind]}, ${limits(x.low, x.high)}`} badge={state(x)} next={o.can_place && <PlaceForm {...common} place={x} />} />} />
      )}
    </FormSection>
  );
}

// The words of an entry of the new kinds, for the table and the rows of a narrow window.
export const registerLine = (e: Entry): string | null =>
  e.kind === "waste_stored" ? `${WASTE[e.waste_category!]} · ${grams(e.quantity_grams!)}`
  : e.kind === "temperature" ? `${e.place_name}, ${SLOT[e.slot!].toLowerCase()}`
  : e.kind === "emergency_kit" ? (e.kit_event === "check" ? "Kit diperiksa" : e.kit_event === "opened" ? "Kit dibuka" : e.kit_continue ? "Tindakan suntik dan laser tetap berjalan" : "Tindakan suntik dan laser ditunda")
  : null;
export const registerQuiet = (e: Entry): string | null =>
  e.kind === "waste_stored" ? `${STORAGE[e.storage!]} · batas simpan ${date(e.store_until!)}`
  : e.kind === "temperature" ? `Sekarang ${degrees(e.temp_now!)} · terendah ${degrees(e.temp_low!)} · tertinggi ${degrees(e.temp_high!)} · batas ${limits(e.limit_low, e.limit_high)}`
  : e.kind === "emergency_kit" ? [e.items, e.patient_name, e.nearest_expiry && `kedaluwarsa terdekat ${date(e.nearest_expiry)}`].filter(Boolean).join(" · ")
  : null;
export const RegisterMarks = ({ e }: { e: Entry }) => (
  <>
    {e.kind === "waste_stored" && !e.corrected && <StatusBadge tone={e.handed_over ? "success" : "neutral"}>{e.handed_over ? "Sudah diserahkan" : "Masih disimpan"}</StatusBadge>}
    {e.kind === "temperature" && <StatusBadge tone={e.out_of_range ? "danger" : "success"}>{e.out_of_range ? "Di luar batas" : "Dalam batas"}</StatusBadge>}
    {e.kit_event === "check" && <StatusBadge tone={e.kit_complete ? "success" : "danger"}>{e.kit_complete ? "Lengkap" : "Tidak lengkap"}</StatusBadge>}
    {e.kit_event === "check" && !e.kit_sealed && <StatusBadge tone="danger">Segel tidak utuh</StatusBadge>}
  </>
);
