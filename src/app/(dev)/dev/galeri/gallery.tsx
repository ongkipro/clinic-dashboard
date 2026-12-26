"use client";
// Component gallery (T-012, PR-86): every base component and state pattern on the
// DESIGN.md tokens, for browser checks at 390/820/1180/1440. Development only: the host
// proxy refuses /dev in production.
import { startTransition, Suspense, useActionState, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CalendarClock, Printer, Trash2 } from "lucide-react";
import { Line, LineChart, XAxis } from "recharts";
import { DayCard } from "@/components/dashboard/day-card";
import { Going } from "@/components/shell/going";
import { RowMenu, WorkRow } from "@/components/templates/rows";
import { RowList } from "@/components/templates/templates";
import { useWorked, WorkedRows } from "@/components/templates/worked-row";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Checkbox } from "@/components/ui/checkbox";
import { Disclosure } from "@/components/ui/disclosure";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  BlockedState,
  EmptyState,
  ErrorState,
  FilteredEmptyState,
  LoadingList,
  PermissionState,
  SuccessNotice,
} from "@/components/ui/states";
import { LinkTabs } from "@/components/ui/link-tabs";
import { StatusBadge } from "@/components/ui/status-badge";
import { Field } from "@/components/ui/field";
import { FileInput } from "@/components/ui/file-input";
import { FormDatePicker } from "@/components/ui/form-date";
import { FormDateTimePicker, FormTimePicker } from "@/components/ui/form-time";
import { FormMonthPicker } from "@/components/ui/form-month";
import { FormInput } from "@/components/ui/form-input";
import { FIELD_INPUT } from "@/components/ui/form-styles";
import { type FormAnswer, FormNotice } from "@/components/ui/form-notice";
import { FormSegmented } from "@/components/ui/form-segmented";
import { FormSelect } from "@/components/ui/form-select";
import { FormSheet, SheetButtons } from "@/components/ui/form-sheet";
import { ABOVE_SAVE_BAR, SaveBar } from "@/components/ui/save-bar";
import { AnsweredButton, SubmitButton } from "@/components/ui/submit-button";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useTrackUnsaved } from "@/components/ui/unsaved";
import { checkAccent } from "@/styles/tokens";

const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });

// Form kit (L-UX4-D §3.1). The demo action answers after 1.5 s: Simpan Draf saves; Simpan Biaya refuses each empty required field
// (a refusal with two fields lists them) or saves. Static panels show both answers without a press.
const SAVED: FormAnswer = { ok: "Biaya dicatat." };
const SAVED_NOTHING: FormAnswer = {};
const REFUSED: FormAnswer = { error: "Periksa 2 isian yang ditandai.", fields: { amount: "Isi jumlah biaya.", receipt: "Lampirkan bukti untuk kas kecil atau tunai." } };
async function demoAction(_: FormAnswer, f: FormData): Promise<FormAnswer> {
  await new Promise((r) => setTimeout(r, 1500));
  if (f.get("intent") === "draft") return { ok: "Draf disimpan." };
  const fields: Record<string, string> = {};
  if (!f.get("amount")) fields.amount = "Isi jumlah biaya.";
  const receipt = f.get("receipt");
  if (!(receipt instanceof File) || receipt.size === 0) fields.receipt = "Lampirkan bukti untuk kas kecil atau tunai.";
  const refused = Object.values(fields);
  if (refused.length === 0) return SAVED;
  return { error: refused.length > 1 ? `Periksa ${refused.length} isian yang ditandai.` : refused[0], fields };
}

// Typed dates and choices (tests/ui/form-controls.spec.ts): the action refuses and repeats what it was sent. `keep`: the form stops React's
// reset, so what was typed stays; without it the fields go back to their defaults.
type Posted = FormAnswer & { n?: number; sent?: string };
async function refuseAction(last: Posted, f: FormData): Promise<Posted> {
  return { error: "Belum disimpan.", n: (last.n ?? 0) + 1, sent: ["day", "month", "time", "room"].map((k) => f.get(k)).join("|") };
}
function TypedKit({ keep }: { keep: boolean }) {
  const [s, act, pending] = useActionState<Posted, FormData>(refuseAction, {});
  const ref = useRef<HTMLFormElement>(null);
  useTrackUnsaved(`galeri-${keep}`, ref, s);
  return (
    <form ref={ref} action={act} onReset={keep ? (e) => e.preventDefault() : undefined} aria-label={keep ? "Isian tetap" : "Isian kembali"} data-sent={s.sent} className={`grid min-w-0 max-w-3xl gap-4 ${ABOVE_SAVE_BAR}`}>
      <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2">
        <Field label="Tanggal">{(c) => <FormDatePicker {...c} name="day" defaultValue="2026-12-01" required />}</Field>
        <Field label="Bulan">{(c) => <FormMonthPicker {...c} name="month" defaultValue="2026-12" />}</Field>
        <Field label="Jam">{(c) => <FormTimePicker {...c} name="time" defaultValue="09:00" />}</Field>
        <Field label="Ruang">{(c) => <FormSelect {...c} name="room" placeholder="Pilih ruang" options={[{ value: "a", label: "Ruang Laser dan Perawatan Wajah Lantai Dua" }, { value: "b", label: "Ruang B" }]} />}</Field>
      </div>
      <SaveBar answer={s} pending={pending} note="Contoh, tidak disimpan." cancelHref="/dev/templat">Kirim</SaveBar>
    </form>
  );
}

function FormKit() {
  const [s, act] = useActionState(demoAction, {});
  return (
    <form action={act} aria-label="Contoh Catat Biaya" className="@container grid min-w-0 max-w-3xl gap-3">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 @min-[40em]:grid-cols-2">
        <Field label="Jumlah (Rp)" error={s.fields?.amount} help="Ketik angka saja; baris di bawahnya hanya tampilan.">
          {(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" placeholder="Contoh: 250000" />}
        </Field>
        <Field label="No. faktur pemasok" optional>
          {(c) => <input {...c} name="invoice" maxLength={60} placeholder="Contoh: INV-2026-001" className={FIELD_INPUT} />}
        </Field>
      </div>
      <Field label="Waktu bayar" optional>{(c) => <FormDateTimePicker {...c} name="paid_at" defaultValue="2026-12-20T09:00" />}</Field>
      <Field label="Bukti (wajib)" help="Foto atau PDF nota, maksimal 5 MB." error={s.fields?.receipt}>
        {(c) => <FileInput {...c} name="receipt" accept="image/jpeg,image/png,application/pdf" />}
      </Field>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <SubmitButton name="intent" value="save">Simpan Biaya</SubmitButton>
        <AnsweredButton name="intent" value="draft" variant="secondary" answer={s.ok === "Draf disimpan." ? s : SAVED_NOTHING}>Simpan Draf</AnsweredButton>
      </div>
    </form>
  );
}

// A worklist whose rows change with the answer (tests/ui/layer.spec.ts): the first press takes the row out of the list, so the next patient
// comes to its place; the second list keeps its row and shows the next step in the same place.
const wait = () => new Promise((r) => setTimeout(r, 300));
function Arrivals() {
  const [here, act, pending] = useActionState(async (n: string[], f: FormData) => { await wait(); return [...n, String(f.get("name"))]; }, []);
  return (
    <>
      <RowList label="Belum datang">
        {["Sinta Contoh", "Dewi Contoh", "Rani Contoh"].filter((n) => !here.includes(n)).map((n) => (
          <WorkRow key={n} person name={n} detail="Peeling Wajah" next={
            <form action={act} className="contents"><input type="hidden" name="name" value={n} /><Button type="submit" variant="secondary" size="sm" aria-disabled={pending}>Pasien Datang</Button></form>} />
        ))}
      </RowList>
      <p data-slot="arrived" className="m-0 text-sm text-muted-foreground">{`Datang: ${here.length}`}</p>
    </>
  );
}
const STEPS = ["Panggil", "Mulai", "Selesai"];
function Steps() {
  const [at, act, pending] = useActionState(async (n: number) => { await wait(); return n + 1; }, 0);
  return (
    <RowList label="Antrean contoh">
      <WorkRow person name="Maya Contoh" detail="Konsultasi" next={<form action={act} className="contents"><Button type="submit" variant="secondary" size="sm" aria-disabled={pending}>{STEPS[at % 3]}</Button></form>} />
    </RowList>
  );
}

// A board whose rows are worked on (templates/worked-row.tsx): with the answer the server puts the patient in the other list, last; the row stays
// where it is, says "Tercatat", and shows its next step after that.
type Came = Record<string, number>; // 0 not here, 1 here, 2 called
const PATIENTS = ["Laras Contoh", "Maya Contoh", "Nadia Contoh"];
function BoardStep({ name, at, act }: { name: string; at: number; act: (n: string) => Promise<void> }) {
  const worked = useWorked();
  const [, go, pending] = useActionState(async () => { await wait(); worked(at === 0 ? "Tercatat" : "Dipanggil"); await act(name); return null; }, null);
  return <form action={go} aria-label={`${name} contoh`}><Button type="submit" variant="secondary" size="sm" aria-disabled={pending}>{at === 0 ? (pending ? "Mencatat…" : "Pasien Datang") : pending ? "Memanggil…" : "Panggil"}</Button></form>;
}
function WorkedBoard() {
  const [came, setCame] = useState<Came>({});
  const groups = useMemo(() => ({ belum: PATIENTS.filter((n) => !came[n]), sudah: PATIENTS.filter((n) => came[n]).reverse() }), [came]);
  const act = async (n: string) => { startTransition(() => setCame((c) => ({ ...c, [n]: (c[n] ?? 0) + 1 }))); };
  return (
    <div data-gallery="papan" className="grid min-w-0 gap-3">
      <DayCard done={PATIENTS.filter((n) => (came[n] ?? 0) > 1).length} all={PATIENTS.length} line={`${groups.sudah.length} sedang berjalan · ${groups.belum.length} belum datang`} next={groups.belum[0] ? `09.00 ${groups.belum[0]}` : "Tidak ada janji berikutnya"} />
      <WorkedRows groups={groups} exists={() => true}>
        {(placed) => (["belum", "sudah"] as const).filter((g) => placed[g].length > 0).map((g) => (
          <div key={g} data-worklist={g} className="grid min-w-0 gap-2">
            <p className="m-0 text-sm font-medium">{`${g === "belum" ? "Papan belum" : "Papan sudah"} (${groups[g].length})`}</p>
            <RowList label={`Papan ${g}`}>
              {placed[g].map((n) => (
                <WorkRow key={n} work={n} person name={n} lead="09.00" detail="Peeling Wajah" badge={<StatusBadge tone={came[n] ? "success" : "neutral"}>{came[n] ? "Sudah datang" : "Terjadwal"}</StatusBadge>}
                  next={(came[n] ?? 0) < 2 && <BoardStep key={came[n] ?? 0} name={n} at={came[n] ?? 0} act={act} />} more={<RowMenu label={`Tindakan lain untuk ${n}`} />} />
              ))}
            </RowList>
          </div>
        ))}
      </WorkedRows>
    </div>
  );
}

const noSubscribe = () => () => {};
const trend = [
  { label: "Sen", masuk: 4200000, selesai: 3100000 },
  { label: "Sel", masuk: 3800000, selesai: 3900000 },
  { label: "Rab", masuk: 5245000, selesai: 2970000 },
];
const trendConfig = {
  masuk: { label: "Uang masuk", color: "var(--chart-1)" },
  selesai: { label: "Layanan selesai", color: "var(--chart-2)" },
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-labelledby={title}>
      <h2 id={title} className="m-0 text-[1.18rem] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function Gallery() {
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false); // Recharts draws in the browser only; a date field reads today and a sheet draws a key
  const [accent, setAccent] = useState("#4FC3F7");
  const result = (() => {
    try {
      return checkAccent(accent);
    } catch {
      return null;
    }
  })();

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8">
      <Suspense><Going /></Suspense>
      <Section title="Tombol">
        <div className="flex flex-wrap gap-2">
          <Button>Simpan</Button>
          <Button variant="plain">Batal</Button>
          <Button variant="secondary">Lihat Riwayat</Button>
          <Button variant="outline">Ekspor</Button>
          <Button variant="destructive">Batalkan Janji</Button>
          <Button variant="secondary" disabled>Tidak tersedia</Button>
          <Button variant="ghost">Lewati</Button>
          <Button disabled>Simpan Harga</Button>
          <Button aria-disabled aria-busy>Memproses…</Button>
        </div>
        <div className="max-w-sm">
          <Button size="lg">Terima Pembayaran</Button>
        </div>
        <div className="flex w-36 items-start"><Button variant="outline" data-gallery="wrap">Tugaskan Pelindungan Data</Button></div>
      </Section>

      <Section title="Pilihan">
        <div className="flex flex-wrap gap-6">
          <label className="inline-flex min-h-[var(--target)] items-center gap-3 text-sm"><Switch />Pengingat WhatsApp</label>
          <label className="inline-flex min-h-[var(--target)] items-center gap-3 text-sm"><Checkbox />Data sudah diperiksa</label>
          <label className="inline-flex min-h-[var(--target)] items-center gap-3 text-sm"><input type="checkbox" defaultChecked />Kirim pengingat</label>
          <label className="inline-flex min-h-[var(--target)] items-center gap-3 text-sm"><input type="radio" name="bayar" defaultChecked />Tunai</label>
          <label className="inline-flex min-h-[var(--target)] items-center gap-3 text-sm"><input type="radio" name="bayar" />QRIS</label>
        </div>
        <div className="max-w-md"><FormSegmented aria-label="Jenis kulit" options={["Kering", "Normal", "Berminyak"].map((label) => ({ value: label, label }))} /></div>
      </Section>

      <Section title="Tab">
        <LinkTabs label="Dua segmen" items={[{ label: "Baru", href: "/dev/galeri", active: true, count: 3 }, { label: "Dibaca", href: "/dev/galeri" }]} />
        <LinkTabs label="Banyak segmen" items={["Pemasok", "Purchase Order", "Penerimaan", "Transfer", "Retur", "Utang"].map((label) => ({ label, href: `/dev/galeri?t=${label}`, active: label === "Utang" }))} />
        <LinkTabs label="Saringan" variant="pills" items={["Semua", "Belum bayar", "Selesai"].map((label) => ({ label, href: `/dev/galeri?s=${label}`, active: label === "Belum bayar" }))} />
      </Section>

      <Section title="Buka tutup">
        <Disclosure summary="Selesai" count={6} tone="heading"><p className="m-0 text-sm">Enam kunjungan selesai.</p></Disclosure>
        <Disclosure summary="Versi sebelumnya"><p className="m-0 text-sm">Belum ada.</p></Disclosure>
        <Disclosure summary="Cabut sesi" tone="danger"><p className="m-0 text-sm">Sesi berakhir di semua perangkat.</p></Disclosure>
      </Section>

      <Section title="Grafik">
        {mounted && <ChartContainer config={trendConfig} className="aspect-auto h-60 w-full max-w-[760px] min-w-0">
          <LineChart data={trend} margin={{ top: 10, right: 16, left: 16, bottom: 4 }} aria-label="Uang masuk dan layanan selesai per hari">
            <XAxis dataKey="label" tickLine={false} axisLine={false} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <ChartLegend content={<ChartLegendContent />} />
            <Line dataKey="masuk" stroke="var(--chart-1)" strokeWidth={2.5} isAnimationActive={false} />
            <Line dataKey="selesai" stroke="var(--chart-2)" strokeWidth={2.5} strokeDasharray="6 4" isAnimationActive={false} />
          </LineChart>
        </ChartContainer>}
      </Section>

      <Section title="Status">
        <div className="flex flex-wrap gap-2">
          <StatusBadge tone="success">Lunas</StatusBadge>
          <StatusBadge tone="warning">Belum dibayar</StatusBadge>
          <StatusBadge tone="danger">Alergi</StatusBadge>
          <StatusBadge tone="locked">Ditandatangani</StatusBadge>
          <StatusBadge tone="neutral">Terjadwal</StatusBadge>
          <StatusBadge tone="draft">Draf</StatusBadge>
          <StatusBadge tone="blocked">Terblokir</StatusBadge>
        </div>
      </Section>

      <Section title="Uang dan angka">
        <p className="tabular m-0 text-[1.65rem] font-bold">{rupiah.format(1_250_000)}</p>
        <p className="tabular m-0 text-[var(--label-2)]">Sisa tagihan {rupiah.format(350_000)} · 14.30 WIB</p>
      </Section>

      <Section title="Lembar (sheet)">
        <Drawer>
          <DrawerTrigger asChild>
            <Button variant="outline" className="justify-self-start">Buka Lembar</Button>
          </DrawerTrigger>
          <DrawerContent>
            <DrawerHeader>
              <DrawerTitle>Ubah Jadwal</DrawerTitle>
              <DrawerDescription>Pilih jam baru untuk janji ini.</DrawerDescription>
            </DrawerHeader>
            <DrawerFooter>
              <Button>Simpan</Button>
              <DrawerClose asChild>
                <Button variant="plain">Batal</Button>
              </DrawerClose>
            </DrawerFooter>
          </DrawerContent>
        </Drawer>
      </Section>

      <Section title="Lapisan">
        <div className="flex flex-wrap gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline">Tindakan</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuItem><CalendarClock aria-hidden="true" />Ubah Jadwal</DropdownMenuItem>
              <DropdownMenuCheckboxItem checked>Tampilkan yang selesai</DropdownMenuCheckboxItem>
              <DropdownMenuItem disabled><Printer aria-hidden="true" />Cetak Kuitansi · belum dibayar</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive"><Trash2 aria-hidden="true" />Batalkan Janji</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <TooltipProvider>
            {["Cetak Daftar", "Unduh Daftar"].map((l) => (
              <Tooltip key={l}>
                <TooltipTrigger asChild><Button variant="outline">{l}</Button></TooltipTrigger>
                <TooltipContent>{l} hari ini</TooltipContent>
              </Tooltip>
            ))}
          </TooltipProvider>
          <AlertDialog>
            <AlertDialogTrigger asChild><Button variant="destructive">Batalkan Transaksi</Button></AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Batalkan transaksi ini?</AlertDialogTitle>
                <AlertDialogDescription>Jumlah {rupiah.format(1_250_000)} dicatat sebagai pembatalan.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Batal</AlertDialogCancel>
                <AlertDialogAction variant="destructive">Batalkan Transaksi</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Dialog>
            <DialogTrigger asChild><Button variant="outline">Tarik Persetujuan</Button></DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Tarik persetujuan pasien?</DialogTitle>
                <DialogDescription>Tindakan tidak dapat dimulai sesudahnya.</DialogDescription>
              </DialogHeader>
              <Field label="Alasan">{(c) => <FormInput {...c} name="reason" placeholder="Contoh: pasien berubah pikiran" />}</Field>
              <DialogFooter>
                <DialogClose asChild><Button variant="outline">Batal</Button></DialogClose>
                <Button variant="destructive">Tarik Persetujuan</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </Section>

      <Section title="Lembar formulir">
        {mounted && <FormSheet label="Tambah Depot" note="Depot adalah tempat menyimpan stok." answer={{}}>{(key) => (
          <form method="post" className="grid min-w-0 gap-3" onSubmit={(e) => e.preventDefault()}>{key}
            <Field label="Nama depot">{(c) => <FormInput {...c} name="name" placeholder="Contoh: Gudang" />}</Field>
            <Field label="Mulai dipakai">{(c) => <FormDatePicker {...c} name="from" />}</Field>
            <SheetButtons save="Simpan Depot" />
          </form>
        )}</FormSheet>}
      </Section>

      <Section title="Keadaan layar">
        <LoadingList label="Memuat daftar pasien" />
        <EmptyState message="Belum ada pasien." action="Daftarkan Pasien" />
        <FilteredEmptyState message="Tidak ada janji untuk filter ini." />
        <ErrorState message="Koneksi terputus." />
        <PermissionState object="log audit" page="/audit" role="bc" />
        <BlockedState reason="Belum dibayar" unblock="Kasir dapat menerima pembayaran" />
        <SuccessNotice message="Pembayaran diterima." />
      </Section>

      <Section title="Warna aksen klinik">
        <label className="grid min-w-0 max-w-sm grid-cols-[minmax(0,1fr)] gap-1.5">
          <span className="text-[0.94rem] font-semibold">Kode warna</span>
          <input
            className="min-h-[var(--target)] w-full min-w-0 rounded-[var(--radius-field)] border border-[var(--control-border)] bg-white px-3 font-mono"
            placeholder="#0A6E86"
            value={accent}
            onChange={(e) => setAccent(e.target.value)}
          />
        </label>
        {result === null ? (
          <p className="m-0 text-destructive" role="alert">Masukkan kode warna seperti #0A6E86.</p>
        ) : result.ok ? (
          <p className="m-0 text-success" role="status">Warna dapat dipakai.</p>
        ) : (
          <div role="alert" className="grid gap-1 text-destructive">
            <p className="m-0">
              Kontras kurang:{" "}
              {result.failures.map((f) => `${f.against} ${f.ratio.toFixed(2)}:1`).join(", ")} (minimal 4,5:1).
            </p>
            {result.suggestion && <p className="m-0">Coba {result.suggestion}.</p>}
          </div>
        )}
      </Section>

      <Section title="Keadaan isian">
        {/* The same box in every state (tests/ui/controls.spec.ts measures it). */}
        {([["Biasa", {}], ["Salah", { "aria-invalid": true }], ["Terkunci", { disabled: true }]] as const).map(([state, p]) => (
          <div key={state} data-state-row={state} className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-3">
            <input aria-label={`Teks ${state}`} placeholder="Contoh: Kartika Sari" defaultValue="Kartika Sari" className={FIELD_INPUT} {...p} />
            <NativeSelect aria-label={`Pilihan ${state}`} {...p}><option>Klinik Estetika Kemang</option></NativeSelect>
            <Textarea aria-label={`Catatan ${state}`} defaultValue="Kulit sensitif." {...p} />
            {mounted && <FormDatePicker aria-label={`Tanggal ${state}`} defaultValue="2026-12-01" {...p} />}
            {mounted && <FormTimePicker aria-label={`Jam ${state}`} defaultValue="09:00" {...p} />}
            {mounted && <FormSelect aria-label={`Ruang ${state}`} defaultValue="a" options={[{ value: "a", label: "Ruang A" }, { value: "b", label: "Ruang B" }]} {...p} />}
          </div>
        ))}
      </Section>

      <Section title="Isian ketik">
        {mounted && <><TypedKit keep /><TypedKit keep={false} /></>}
      </Section>

      <Section title="Formulir">
        <FormNotice answer={SAVED} />
        <FormNotice answer={REFUSED} />
        {mounted && <FormKit />}
        {mounted && <><Arrivals /><Steps /><WorkedBoard /></>}
      </Section>
    </div>
  );
}
