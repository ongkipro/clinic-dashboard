// /fitur/stok-apotek: one batch from delivery to treatment, and which one is taken first. Stock goes out once, at use or hand-over (0079);
// suggestion by nearest expiry; a held or recalled batch is refused; blind count with approval of the difference by somebody else.
import batchHp from "../gambar/batch-hp.webp";
import batch from "../gambar/batch.webp";
import kartuHp from "../gambar/kartu-stok-hp.webp";
import kartu from "../gambar/kartu-stok.webp";
import { Band, BODY, DemoButton, Exhibit, H2, H3, Near, PageHead, Shot, Waits } from "../_parts";

const SHELF = [
  { no: "VC-101", till: "Maret 2027", left: 6, state: "Disarankan lebih dulu", tone: "f4" },
  { no: "VC-118", till: "Agustus 2027", left: 24, state: "Dipakai setelah itu", tone: "f1" },
  { no: "VC-097", till: "Mei 2027", left: 9, state: "Ditarik produsen, tidak bisa dipakai", tone: "off" },
];
const PATH = [
  { what: "Datang dari pemasok", who: "Apoteker", change: "+40", store: 40, room: 0, note: "Nomor batch dan kedaluwarsa dicatat sebelum barang masuk rak." },
  { what: "Dikirim ke cabang lain", who: "Apoteker", change: "−10", store: 30, room: 0, note: "Cabang tujuan menghitung saat menerima. Yang kurang atau rusak harus diputuskan." },
  { what: "Dibawa ke ruang tindakan", who: "Apoteker", change: "6", store: 24, room: 6, note: "Ampulnya pindah ke ruang tindakan. Jumlah milik cabang belum berkurang." },
  { what: "Dipakai untuk pasien", who: "Perawat", change: "−1", store: 24, room: 5, note: "Di sini stok berkurang, dengan nama petugas dan kunjungannya.", used: true },
  { what: "Sisa kembali ke gudang", who: "Perawat, diperiksa apoteker", change: "5", store: 29, room: 0, note: "Ampul yang belum dibuka dan masih layak kembali ke stok setelah diperiksa apoteker." },
];

// Where the forty stand after this step: one bar out of 40 for each place.
const Place = ({ name, n }: { name: string; n: number }) => (
  <div className="min-w-0">
    <p className="m-0 flex flex-wrap items-baseline justify-between gap-x-2 text-[1rem] leading-snug"><span className="text-[var(--label-2)]">{name}</span><span className="text-[1.25rem] font-bold tabular-nums">{n}</span></p>
    <svg viewBox="0 0 40 1" preserveAspectRatio="none" aria-hidden="true" className="mt-1 block h-3 w-full rounded-[4px] bg-[var(--surface-2)]"><rect width={n} height="1" fill="var(--c)" /></svg>
  </div>
);

const Vial = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 40 64" aria-hidden="true" className="block h-14 w-auto shrink-0">
    <rect x="13" y="2" width="14" height="10" rx="2" fill={off ? "var(--border)" : "var(--c)"} />
    <path d="M15 12h10v6l7 8v32a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V26l7-8Z" fill={off ? "var(--surface-2)" : "var(--c-soft)"} stroke={off ? "var(--border)" : "var(--c)"} strokeWidth="2" />
    {off ? <path d="M10 28l20 30" stroke="var(--danger)" strokeWidth="3" strokeLinecap="round" /> : <rect x="9" y="38" width="22" height="14" fill="var(--c)" opacity=".5" />}
  </svg>
);

export function Stok() {
  return (
    <>
      <PageHead
        title="Tahu bahan mana yang habis, dan siapa yang memakainya"
        lead="Setiap ampul, krim, dan obat punya batch, tanggal kedaluwarsa, dan cabang. Saat perawat perlu serum, sistem menunjuk batch yang harus dihabiskan lebih dulu."
        up={{ label: "Fitur", href: "/fitur", here: "Stok dan apotek" }}
        aside={
          <Exhibit name="Satu rak, tiga batch serum yang sama">
            <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0">
              {SHELF.map((s) => (
                <li key={s.no} className={`${s.tone} flex min-w-0 flex-col items-start gap-x-4 gap-y-2 @min-[18em]:flex-row @min-[18em]:items-center rounded-[var(--radius-field)] border-2 px-2 py-3 @min-[18em]:px-4 ${s.tone === "f4" ? "border-[var(--c)]" : "border-[var(--border)]"}`}>
                  <Vial off={s.tone === "off"} />
                  <div className="min-w-0 flex-1">
                    <p className="m-0 text-[1.125rem] font-semibold leading-snug">Kedaluwarsa {s.till}</p>
                    <p className="m-0 text-[1rem] text-[var(--label-2)]">Batch {s.no}, sisa {s.left}</p>
                    <p className={`m-0 mt-1 font-medium leading-snug ${s.tone === "off" ? "text-[var(--danger)]" : "text-[var(--c)]"}`}>{s.state}</p>
                  </div>
                </li>
              ))}
            </ul>
          </Exhibit>
        }
      >
        <DemoButton />
      </PageHead>

      <Band labelledBy="h-jalan">
        <h2 id="h-jalan" className={H2}>Perjalanan 40 ampul serum</h2>
        <p className={`${BODY} mt-4 max-w-[66ch]`}>Memilih layanan di jadwal atau kasir belum mengubah stok. Angkanya berubah saat barangnya berpindah atau dipakai.</p>
        <ol className="f4 m-0 mt-10 list-none p-0">
          {PATH.map((p) => (
            <li key={p.what} className={`grid min-w-0 grid-cols-1 gap-x-5 gap-y-1 border-t border-[var(--border)] py-5 @min-[18em]:grid-cols-[4.5rem_minmax(0,1fr)] @min-[58em]:grid-cols-[5.5rem_minmax(0,15rem)_minmax(0,1fr)_22rem] @min-[58em]:items-center ${p.used ? "bg-[var(--c-soft)]" : ""}`}>
              <span className={`text-[1.75rem] font-bold leading-none tabular-nums @min-[18em]:pl-3 ${p.used ? "text-[var(--c)]" : "text-[var(--label-2)]"}`}>{p.change}</span>
              <span className="min-w-0"><span className="block text-[1.1875rem] font-semibold leading-snug">{p.what}</span><span className="text-[1.0625rem] text-[var(--label-2)]">{p.who}</span></span>
              <span className={`${BODY} @min-[18em]:col-start-2 @min-[58em]:col-start-auto`}>{p.note}</span>
              <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-3 @min-[18em]:col-start-2 @min-[18em]:pr-3 @min-[22em]:grid-cols-2 @min-[58em]:col-start-auto @min-[58em]:mt-0 @min-[58em]:pr-3"><Place name="Di gudang" n={p.store} /><Place name="Di ruang" n={p.room} /></div>
            </li>
          ))}
        </ol>
        <p className="m-0 mt-4 text-[0.9375rem] text-[var(--label-2)]">Angka hanya contoh.</p>
      </Band>

      <Band ground="pale" labelledBy="h-kartu">
        <div className="grid grid-cols-1 items-center gap-10 @min-[56em]:grid-cols-2 @min-[56em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-kartu" className={H2}>Ada yang kurang? Baca kartu stoknya dari yang terakhir</h2>
            <p className={`${BODY} mt-4 max-w-[60ch]`}>Kartu Stok menulis setiap masuk dan keluar bersama batch, waktu, dan nama. Anda tidak perlu menanyai satu ruangan untuk mencari satu ampul.</p>
            <h3 className={`${H3} mt-8`}>Hitung stok tanpa melihat angka sistem</h3>
            <p className={`${BODY} mt-1.5 max-w-[60ch]`}>Petugas menulis jumlah yang ia lihat di rak, tanpa diberi tahu angka sistem. Selisih di atas batas menunggu persetujuan orang lain.</p>
          </div>
          <div className="min-w-0 @min-[56em]:order-first">
            <Shot pic={kartu} phone={kartuHp} name="Kartu Stok, dua catatan terakhir" alt="Dua catatan sebuah ampul: satu dipakai perawat, satu masuk ke ruang oleh apoteker, dengan sisa batch, waktu, dan nama" />
          </div>
        </div>
      </Band>

      <Band labelledBy="h-tarik">
        <div className="grid grid-cols-1 items-center gap-10 @min-[56em]:grid-cols-2 @min-[56em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-tarik" className={H2}>Produsen menarik satu batch, Anda tahu siapa penerimanya</h2>
            <p className={`${BODY} mt-4 max-w-[60ch]`}>Batch itu langsung tidak bisa dipakai. Lacak penerima menunjukkan pasien yang sudah mendapatkannya, sehingga klinik tahu siapa yang harus dihubungi.</p>
            <div className="mt-8"><Waits title="Di luar KlinikMu">Narkotika dan psikotropika tidak dikelola di sini.</Waits></div>
          </div>
          <Shot pic={batch} phone={batchHp} name="Batch dan Kedaluwarsa" alt="Satu batch masker berstatus Ditarik, dengan alasan, sisa 18 buah, dan tombol Lacak penerima" />
        </div>
        <div className="mt-14">
          <Near items={[{ href: "/fitur/rekam-medis", label: "Rekam medis", why: "Resep dan bahan berawal dari lembar dokter." }, { href: "/fitur/komisi-keuangan", label: "Komisi dan keuangan", why: "Nilai stok dan utang pemasok." }]} />
        </div>
      </Band>
    </>
  );
}
