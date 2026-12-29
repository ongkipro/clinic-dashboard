// /fitur/komisi-keuangan: from a paid treatment to the slip. BILL-15: a percentage of the allocated payment after discount without tax; the
// performer only for a finished treatment; a refund adjusts; one batch a month, asked by finance and approved by the Owner (0102).
import komisiHp from "../gambar/komisi-hp.webp";
import komisi from "../gambar/komisi.webp";
import penjualanHp from "../gambar/penjualan-hp.webp";
import penjualan from "../gambar/penjualan.webp";
import { Band, BODY, DemoButton, Exhibit, H2, H3, Near, PageHead, Pick, Shot } from "../_parts";

function Slip({ lines, total, note }: { lines: [string, string, string][]; total: string; note: string }) {
  return (
    <div>
      <dl className="m-0">
        {lines.map(([who, how, sum]) => (
          <div key={who} className="grid grid-cols-1 gap-x-4 @min-[18em]:grid-cols-[minmax(0,1fr)_auto] @min-[18em]:items-baseline border-t border-[var(--border)] py-3">
            <dt className="min-w-0"><span className="block text-[1.125rem] font-semibold">{who}</span><span className="text-[1rem] text-[var(--label-2)]">{how}</span></dt>
            <dd className="m-0 whitespace-nowrap text-[1.25rem] font-semibold tabular-nums">{sum}</dd>
          </div>
        ))}
        <div className="grid grid-cols-1 gap-x-4 @min-[18em]:grid-cols-[minmax(0,1fr)_auto] @min-[18em]:items-baseline border-t-2 border-[var(--tint)] pt-3">
          <dt className="font-semibold">Komisi dari tagihan ini (rupiah)</dt>
          <dd className="m-0 whitespace-nowrap text-[1.625rem] font-bold tabular-nums text-[var(--tint-ink)]">{total}</dd>
        </div>
      </dl>
      <p className={`${BODY} mt-4`}>{note}</p>
    </div>
  );
}

const MONTH = [
  { when: "Rekap diajukan", who: "keuangan", text: "Setelah bulan berakhir, komisi yang belum dibayar masuk ke satu rekap, per orang dan per tagihan." },
  { when: "Rekap disetujui", who: "Owner", text: "Anda bisa membuka angka siapa pun sampai ke tindakannya, lalu menyetujui satu kali." },
  { when: "Komisi dibayar", who: "keuangan", text: "Setelah pembayaran dicatat, setiap staf membaca slipnya sendiri." },
  { when: "Bulan dikunci", who: "keuangan", text: "Daftar periksa menunjukkan yang belum beres: shift yang masih terbuka, selisih kas, serta QRIS dan EDC yang belum cair." },
];

export function Komisi() {
  return (
    <>
      <PageHead
        title="Setiap angka komisi bisa ditelusuri"
        lead="Setiap angka di slip komisi berasal dari satu tagihan dan satu tindakan. Staf bisa memeriksanya sendiri, dan Anda tidak menghitung ulang di spreadsheet."
        up={{ label: "Fitur", href: "/fitur", here: "Komisi dan keuangan" }}
        aside={
          <Exhibit name="Persentase ditentukan klinik Anda">
            <Pick
              big
              id="slip"
              legend="Facial 500 ribu rupiah, dibayar lunas oleh pasien"
              options={[
                { label: "Baru dibayar", view: <Slip lines={[["Rani, yang menjual", "5% dari pembayaran", "25.000"], ["Sinta, yang mengerjakan", "menunggu tindakan selesai", "0"]]} total="25.000" note="Uang sudah diterima, tetapi perawatannya belum dikerjakan." /> },
                { label: "Tindakan selesai", view: <Slip lines={[["Rani, yang menjual", "5% dari pembayaran", "25.000"], ["Sinta, yang mengerjakan", "10% dari pembayaran", "50.000"]]} total="75.000" note="Komisi Sinta baru muncul setelah ia menyelesaikan perawatannya." /> },
                { label: "Refund 100 ribu", view: <Slip lines={[["Rani, yang menjual", "disesuaikan −5.000", "20.000"], ["Sinta, yang mengerjakan", "disesuaikan −10.000", "40.000"]]} total="60.000" note="Kelebihan yang sudah dibayar dipotong dari komisi berikutnya, paling banyak setengahnya setiap rekap, dengan catatan asalnya." /> },
              ]}
            />
          </Exhibit>
        }
      >
        <DemoButton />
      </PageHead>

      <Band labelledBy="h-bulan">
        <div className="grid grid-cols-1 items-start gap-12 @min-[58em]:grid-cols-2 @min-[58em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-bulan" className={H2}>Akhir bulan tanpa lembur</h2>
            <ol className="m-0 mt-8 list-none border-l-2 border-[var(--tint)] p-0 pl-6">
              {MONTH.map((m) => (
                <li key={m.when} className="relative pb-7 last:pb-0 before:absolute before:-left-[calc(1.5rem+7px)] before:top-2 before:size-3 before:rounded-full before:bg-[var(--tint)] before:content-['']">
                  <h3 className={H3}>{m.when} <span className="font-normal text-[var(--label-2)]">oleh {m.who}</span></h3>
                  <p className={`${BODY} mt-1`}>{m.text}</p>
                </li>
              ))}
            </ol>
          </div>
          <Shot pic={komisi} phone={komisiHp} name="Rekap Komisi" alt="Rekap Komisi dengan komisi yang masih berjalan, rekap Desember yang masih draf, dan rekap November yang sudah dibayar" />
        </div>
      </Band>

      <Band ground="pale" labelledBy="h-cabang">
        <div className="grid grid-cols-1 items-center gap-10 @min-[56em]:grid-cols-2 @min-[56em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-cabang" className={H2}>Cabang mana yang menjual, dan mana yang sudah mengerjakan</h2>
            <p className={`${BODY} mt-4 max-w-[60ch]`}>Laporan memisahkan uang yang diterima, layanan yang selesai, dan yang baru terjual. Anda melihat cabang yang banyak menjual paket tetapi belum mengerjakannya.</p>
            <h3 className={`${H3} mt-8`}>Pengeluaran ada di tempat yang sama</h3>
            <p className={`${BODY} mt-1.5 max-w-[60ch]`}>Biaya operasional, kas kecil, dan utang pemasok dicatat bersama buktinya. Akuntan Anda menerima berkas yang bisa diunduh.</p>
          </div>
          <div className="min-w-0 @min-[56em]:order-first">
            <Shot pic={penjualan} phone={penjualanHp} name="Laporan Penjualan dan Uang, per cabang" alt="Penjualan, uang masuk, dan layanan selesai untuk dua cabang, dengan jumlah keduanya" />
          </div>
        </div>
      </Band>

      <Band labelledBy="h-tangan">
        <h2 id="h-tangan" className={H2}>Yang tetap di tangan Anda dan akuntan</h2>
        <dl className="m-0 mt-6 grid grid-cols-1 gap-x-14 gap-y-7 @min-[50em]:grid-cols-2">
          <div className="min-w-0"><dt className={H3}>Kapan buku besar resmi dimulai</dt><dd className={`${BODY} mt-1.5 max-w-[60ch]`}>Jurnal dan buku besar tampil sebagai pratinjau sampai Owner memulai buku resmi. Libatkan akuntan Anda untuk langkah ini.</dd></div>
          <div className="min-w-0"><dt className={H3}>Gaji pokok dan PPh 21</dt><dd className={`${BODY} mt-1.5 max-w-[60ch]`}>Gaji pokok tidak dihitung di KlinikMu. Potongan PPh 21 atas komisi dipastikan staf keuangan saat membayar.</dd></div>
        </dl>
        <div className="mt-12">
          <Near items={[{ href: "/fitur/kasir-paket", label: "Kasir dan paket", why: "Tempat setiap angka laporan berawal." }, { href: "/untuk-siapa", label: "Untuk siapa", why: "Yang dilihat Owner dan staf keuangan setiap pagi." }]} />
        </div>
      </Band>
    </>
  );
}
