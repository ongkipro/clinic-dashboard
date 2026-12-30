// /fitur/jadwal-booking: a day at the front desk. The refusal is the exclusion constraint of 0061 (staff and room), its words those of
// src/app/(app)/jadwal/actions.ts; Janji Terdampak, waiting list and Janji Besok are pages of the app.
import terdampakHp from "../gambar/terdampak-hp.webp";
import terdampak from "../gambar/terdampak.webp";
import { Band, BODY, DemoButton, Exhibit, H2, H3, Near, PageHead, Pick, Shot, Waits } from "../_parts";

const HOURS = ["09.00", "10.00", "11.00", "12.00"];
const BLOCK = "z-[1] mx-0.5 min-w-0 rounded-[var(--radius-field)] px-1.5 py-1 text-[0.9375rem] leading-tight";
const TAKEN = `${BLOCK} bg-[var(--c-soft)] text-[var(--c)]`;

// Half hours from 09.00 to 13.00 (rows 2 to 9), three columns: who and what a treatment needs. Where the columns would be narrower than a name
// (a phone at 200 per cent text), the same day stands as a list.
function Day({ at, who, from, till, ok, said, why }: { at: string; who: string; from: string; till: string; ok: boolean; said: string; why: string }) {
  const mine = `${BLOCK} row-span-2 border-2 bg-[var(--surface)] font-semibold ${ok ? "border-[var(--tint)] text-[var(--tint-ink)]" : "border-dashed border-[var(--danger)] text-[var(--danger)]"}`;
  const list: [string, string, boolean?][] = [["dr. Maya", `Ibu Sari, 10.00 sampai 11.00`], ["dr. Larasati", "Ibu Wina, 09.00 sampai 10.00"], ["Ruang laser", "Ibu Sari, 10.00 sampai 11.00"], ["Ibu Dewi", `${who} dan ruang laser, ${from} sampai ${till}`, true]];
  return (
    <div>
      <div className="hidden grid-cols-[3.25rem_repeat(3,minmax(0,1fr))] grid-rows-[auto_repeat(8,2.25rem)] @min-[18em]:grid @min-[26em]:grid-rows-[auto_repeat(8,1.75rem)]">
        {["", "dr. Maya", "dr. Larasati"].map((h) => <span key={h} className="min-w-0 pb-2 text-center text-[0.9375rem] font-semibold leading-tight">{h}</span>)}
        <span className="min-w-0 pb-2 text-center text-[0.9375rem] font-semibold leading-tight">Ruang <span className="@max-[26em]:block">laser</span></span>
        {HOURS.map((h, i) => (
          <span key={h} className={`${["row-start-2", "row-start-4", "row-start-6", "row-start-8"][i]} col-span-4 col-start-1 row-span-2 border-t border-[var(--border)] text-[0.875rem] tabular-nums text-[var(--label-2)]`}>{h}</span>
        ))}
        <span className={`${TAKEN} col-start-2 row-span-2 row-start-4`}>Ibu Sari</span>
        <span className={`${TAKEN} col-start-4 row-span-2 row-start-4`}>Ibu Sari</span>
        <span className={`${TAKEN} col-start-3 row-span-2 row-start-2`}>Ibu Wina</span>
        <span className={`${at} ${mine}`}>Ibu Dewi</span>
        <span className={`${at.split(" ")[1]} col-start-4 ${mine}`}>Ibu Dewi</span>
      </div>
      <dl className="m-0 grid grid-cols-1 gap-3 text-[1.0625rem] leading-snug @min-[18em]:hidden">
        {list.map(([k, v, me]) => <div key={k} className={me ? `border-l-4 pl-3 ${ok ? "border-[var(--tint)]" : "border-[var(--danger)]"}` : ""}><dt className="font-semibold">{k}</dt><dd className="m-0 text-[var(--label-2)]">{v}</dd></div>)}
      </dl>
      <p className={`m-0 mt-4 border-l-4 pl-3 text-[1.0625rem] leading-snug ${ok ? "border-[var(--tint)]" : "border-[var(--danger)]"}`}>
        <strong className="font-semibold">{said}</strong> <span className="text-[var(--label-2)]">{why}</span>
      </p>
    </div>
  );
}

const DAY = [
  { at: "08.10", title: "Dokter mengabarkan sakit", text: "Halaman Janji Terdampak menampilkan semua janji dengan dokter itu. Resepsionis mencari dokter pengganti atau hari lain untuk setiap pasien, lalu mengabari mereka." },
  { at: "10.05", title: "Pasien datang lebih awal", text: "Satu tombol mencatat kedatangannya. Nomor antrean bisa tampil di layar ruang tunggu, dan dokter melihat namanya di antrean." },
  { at: "13.20", title: "Satu pasien batal", text: "Daftar Tunggu menunjukkan siapa yang ingin datang lebih cepat. Resepsionis menawarkan jam kosong itu kepada mereka." },
  { at: "16.30", title: "Memastikan janji besok", text: "Janji Besok memuat pasien yang belum memastikan datang, supaya resepsionis tahu siapa yang perlu ditelepon." },
];

export function Jadwal() {
  return (
    <>
      <PageHead
        title="Jadwal terisi, tanpa janji yang bertabrakan"
        lead="Satu tindakan memerlukan petugas dan ruang pada jam yang sama. KlinikMu memeriksa keduanya sebelum janji tersimpan, juga saat dua resepsionis mengisi bersamaan."
        up={{ label: "Fitur", href: "/fitur", here: "Jadwal dan booking" }}
        aside={
          <Exhibit name="Coba pilih jam untuk pasien baru">
            <div className="f1">
              <Pick
                big
                id="jam"
                legend="Ibu Dewi ingin laser hari ini, satu jam"
                options={[
                  { label: "10.30, dr. Maya", view: <Day at="col-start-2 row-start-5" who="dr. Maya" from="10.30" till="11.30" ok={false} said="Slot itu baru saja terisi. Pilih slot lain." why="dr. Maya masih menangani Ibu Sari sampai pukul 11.00." /> },
                  { label: "10.30, dr. Larasati", view: <Day at="col-start-3 row-start-5" who="dr. Larasati" from="10.30" till="11.30" ok={false} said="Slot itu baru saja terisi. Pilih slot lain." why="dr. Larasati kosong, tetapi ruang lasernya sedang dipakai." /> },
                  { label: "11.00, dr. Maya", view: <Day at="col-start-2 row-start-6" who="dr. Maya" from="11.00" till="12.00" ok said="Janji tersimpan." why="Dokter dan ruang laser sama-sama kosong." /> },
                ]}
              />
            </div>
          </Exhibit>
        }
      >
        <DemoButton />
      </PageHead>

      <Band labelledBy="h-hari">
        <div className="grid grid-cols-1 items-center gap-12 @min-[58em]:grid-cols-2 @min-[58em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-hari" className={H2}>Hari yang tidak berjalan sesuai rencana</h2>
            <ol className="m-0 mt-8 grid list-none grid-cols-1 gap-8 p-0">
              {DAY.map((d) => (
                <li key={d.at} className="grid min-w-0 grid-cols-1 gap-1 @min-[26em]:grid-cols-[4.5rem_minmax(0,1fr)]">
                  <span className="text-[1.25rem] font-bold tabular-nums leading-snug text-[var(--tint)]">{d.at}</span>
                  <div className="min-w-0">
                    <h3 className={H3}>{d.title}</h3>
                    <p className={`${BODY} mt-1.5`}>{d.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <Shot pic={terdampak} phone={terdampakHp} name="Janji Terdampak" alt="Dua janji dengan dokter yang berhalangan: jam, pasien, layanan, tombol Ubah Jadwal, dan tombol Telepon" />
        </div>
      </Band>

      <Band ground="pale" labelledBy="h-online">
        <div className="grid grid-cols-1 items-start gap-x-14 gap-y-6 @min-[56em]:grid-cols-2">
          <div className="min-w-0">
            <h2 id="h-online" className={H2}>Janji yang dibuat pasien sendiri</h2>
            <p className={`${BODY} mt-4 max-w-[60ch]`}>Pasien akan memilih jam yang masih kosong di situs klinik Anda. Janji itu masuk ke kalender yang sama, jadi tidak ada buku kedua yang harus dicocokkan. Untuk layanan tertentu, klinik bisa meminta DP.</p>
          </div>
          <Waits>Booking online baru bisa dibuka setelah akun WhatsApp resmi KlinikMu terhubung, karena kode verifikasi untuk pasien dikirim dari akun itu. DP belum bisa dibayar online. DP yang diterima di klinik sudah bisa dicatat.</Waits>
        </div>
        <div className="mt-10">
          <Near items={[{ href: "/situs-klinik", label: "Situs klinik", why: "Halaman yang dibuka calon pasien sebelum datang." }, { href: "/fitur/rekam-medis", label: "Rekam medis", why: "Yang terjadi setelah pasien dipanggil." }]} />
        </div>
      </Band>
    </>
  );
}
