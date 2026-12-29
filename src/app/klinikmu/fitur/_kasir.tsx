// /fitur/kasir-paket: one bill, and what each amount becomes. BILL-27 (revenue only on performance; every settlement is a liability first), package
// sessions and DP as liabilities (0121, 0123), blind drawer count, discount limit per role. The sums: bill 750.000 = DP 200.000 + QRIS 550.000;
// held 1.800.000 + 200.000, + 550.000, - 1.350.000 (session 600.000, facial 500.000, serum 250.000) = 1.200.000, two sessions.
import kewajibanHp from "../gambar/kewajiban-hp.webp";
import kewajiban from "../gambar/kewajiban.webp";
import { Band, BODY, DemoButton, Exhibit, H2, H3, Near, PageHead, Pick, Shot, Waits } from "../_parts";

const BILL = [["Facial", "satu kali", "500.000"], ["Serum", "dibawa pulang", "250.000"]];
const PAID = [["DP saat janji dibuat", "200.000"], ["QRIS hari ini", "550.000"]];
// Name and amount side by side; below each other where the row is too narrow for both (a phone at 200 per cent text).
const ROW = "grid grid-cols-1 gap-x-4 @min-[18em]:grid-cols-[minmax(0,1fr)_auto] @min-[18em]:items-baseline";

// A vessel of 2.550.000 rupiah; `fill` is its level in per cent, drawn in SVG so that no inline style is needed.
const Vessel = ({ name, sum, fill, tone, note }: { name: string; sum: string; fill: number; tone: string; note: string }) => (
  <div className={`${tone} grid min-w-0 grid-cols-1 items-end gap-x-4 gap-y-3 @min-[18em]:grid-cols-[4.5rem_minmax(0,1fr)] @min-[44em]:grid-cols-1 @min-[44em]:gap-y-4`}>
    <div aria-hidden="true" className="max-w-[9rem]">
      <div className="h-1 rounded-full bg-[var(--c)]" />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="mx-1.5 block h-20 w-[calc(100%-0.75rem)] rounded-b-[var(--radius-panel)] border-2 border-t-0 border-[var(--c)] bg-[var(--surface)] @min-[44em]:h-36">
        <rect y={100 - fill} width="100" height={fill} fill="var(--c)" opacity=".82" />
      </svg>
    </div>
    <div className="min-w-0">
      <dt className="text-[1.0625rem] font-semibold">{name}</dt>
      <dd className="m-0"><span className="block whitespace-nowrap text-[1.75rem] font-bold leading-tight tabular-nums text-[var(--c)]">{sum}</span><span className="block text-[1rem] leading-snug text-[var(--label-2)]">{note}</span></dd>
    </div>
  </div>
);
const Moment = ({ cash, held, done, says }: { cash: [string, number, string]; held: [string, number, string]; done: [string, number, string]; says: string }) => (
  <div className="@container">
    <dl className="m-0 grid grid-cols-1 gap-6 @min-[44em]:grid-cols-3 @min-[44em]:gap-8">
      <Vessel tone="f2" name="Uang masuk hari ini" sum={cash[0]} fill={cash[1]} note={cash[2]} />
      <Vessel tone="f3" name="Titipan pasien" sum={held[0]} fill={held[1]} note={held[2]} />
      <Vessel tone="f1" name="Pendapatan klinik" sum={done[0]} fill={done[1]} note={done[2]} />
    </dl>
    <p className="m-0 mt-7 max-w-[68ch] text-[1.1875rem] leading-relaxed">{says}</p>
  </div>
);

export function Kasir() {
  return (
    <>
      <PageHead
        title="Sisa sesi jelas, uang paket tidak tercampur"
        lead="Ibu Ratna datang untuk sesi laser dari paketnya, menambah facial, dan membawa pulang serum. Facial dan serum masuk ke tagihan. Sesi laser tampil di sampingnya, dan kasir tidak perlu membuka buku paket."
        up={{ label: "Fitur", href: "/fitur", here: "Kasir dan paket" }}
        aside={
          <Exhibit name="Dalam rupiah, tanpa PPN">
            <div className={ROW}>
              <p className="m-0 text-[1.375rem] font-bold tracking-tight">Tagihan Ibu Ratna</p>
              <p className="m-0 font-semibold text-[var(--tint)]">Lunas</p>
            </div>
            <dl className="m-0 mt-3">
              {BILL.map(([what, how, sum]) => (
                <div key={what} className={`${ROW} border-t border-[var(--border)] py-2.5`}>
                  <dt className="min-w-0 text-[1.0625rem] font-semibold">{what}<span className="block text-[1rem] font-normal text-[var(--label-2)]">{how}</span></dt>
                  <dd className="m-0 whitespace-nowrap text-[1.1875rem] tabular-nums">{sum}</dd>
                </div>
              ))}
              <div className={`${ROW} border-t-2 border-[var(--label)] py-3`}>
                <dt className="text-[1.0625rem] font-bold">Yang dibayar</dt><dd className="m-0 whitespace-nowrap text-[1.5rem] font-bold tabular-nums">750.000</dd>
              </div>
              {PAID.map(([k, v]) => (
                <div key={k} className={`${ROW} py-1 text-[1.0625rem] text-[var(--label-2)]`}><dt>{k}</dt><dd className="m-0 whitespace-nowrap tabular-nums">{v}</dd></div>
              ))}
            </dl>
            <div className="f2 mt-4 rounded-[var(--radius-field)] border border-l-8 border-[var(--border)] border-l-[var(--c)] px-4 py-3">
              <p className="m-0 text-[1.0625rem] font-semibold">Laser, sesi ke-3 dari 5</p>
              <p className="m-0 mt-0.5 text-[1rem] leading-snug text-[var(--label-2)]">Sudah dibayar lewat paket, jadi tidak masuk tagihan. Sisa 2 sesi.</p>
            </div>
          </Exhibit>
        }
      >
        <DemoButton />
      </PageHead>

      <Band labelledBy="h-uang">
        <h2 id="h-uang" className={`${H2} max-w-[26ch]`}>Uang yang diterima belum tentu milik klinik</h2>
        <p className={`${BODY} mb-8 mt-4 max-w-[68ch]`}>Beberapa minggu lalu Ibu Ratna membayar paket laser 3 juta rupiah untuk lima sesi. Setiap sesi bernilai 600 ribu rupiah. Lihat apa yang terjadi pada uangnya di hari kunjungan ini.</p>
        <Pick
          id="saat"
          start={2}
          legend="Pilih saatnya"
          options={[
            { label: "Sebelum datang", view: <Moment cash={["0", 0, "belum ada pembayaran"]} held={["2.000.000", 78, "tiga sesi laser dan DP"]} done={["0", 0, "belum ada yang dikerjakan"]} says="Klinik memegang 2 juta rupiah milik Ibu Ratna: tiga sesi laser dan DP." /> },
            { label: "Setelah membayar", view: <Moment cash={["550.000", 22, "QRIS"]} held={["2.550.000", 100, "ditambah facial dan serum"]} done={["0", 0, "tetap nol"]} says="Uang bertambah, pendapatan belum. Selama belum ada yang dikerjakan, uang itu masih titipan Ibu Ratna." /> },
            { label: "Setelah tindakan", view: <Moment cash={["550.000", 22, "QRIS"]} held={["1.200.000", 47, "dua sesi laser tersisa"]} done={["1.350.000", 53, "laser, facial, dan serum"]} says="Tiga hal selesai, tiga hal menjadi pendapatan. Sisa dua sesi tetap tercatat atas nama Ibu Ratna." /> },
          ]}
        />
        <p className="m-0 mt-5 text-[0.9375rem] text-[var(--label-2)]">Angka hanya contoh, dalam rupiah dan tanpa PPN.</p>
      </Band>

      <Band ground="pale" labelledBy="h-titipan">
        <div className="grid grid-cols-1 items-center gap-10 @min-[56em]:grid-cols-2 @min-[56em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-titipan" className={H2}>Berapa yang masih Anda utang kepada pasien?</h2>
            <p className={`${BODY} mt-4 max-w-[60ch]`}>Satu halaman menjumlahkan paket, saldo, dan DP yang belum dipakai, untuk setiap cabang. Di aplikasi, jumlah ini bernama Kewajiban prabayar. Periksa angkanya sebelum membeli alat baru dari uang di rekening.</p>
            <h3 className={`${H3} mt-8`}>Cara bayar boleh dicampur</h3>
            <p className={`${BODY} mb-6 mt-1.5 max-w-[60ch]`}>Tunai, EDC, transfer, QRIS, dan saldo pasien bisa dipakai dalam satu tagihan. Tindakan yang sudah dikerjakan tetapi belum lunas dicatat sebagai piutang atas nama pasien. Kasir mencatat QRIS, EDC, dan transfer setelah uangnya diterima.</p>
            <Waits>Pasien belum bisa membayar online. Sambungan ke penyedia pembayaran belum selesai dibuat.</Waits>
          </div>
          <div className="min-w-0 @min-[56em]:order-first">
            <Shot pic={kewajiban} phone={kewajibanHp} name="Piutang dan Kewajiban Layanan" alt="Rincian kewajiban ke pasien: layanan yang sudah dibayar tetapi belum diberikan, paket, saldo pasien, dan DP booking" />
          </div>
        </div>
      </Band>

      <Band labelledBy="h-laci">
        <h2 id="h-laci" className={H2}>Pukul 21.00, laci kas ditutup</h2>
        <div className="mt-8 grid grid-cols-1 gap-5 @min-[52em]:grid-cols-3">
          {[
            { head: "Kasir menghitung", sum: "1.480.000", text: "Uang di laci dihitung dan ditulis. Angka sistem belum diperlihatkan, supaya hitungannya jujur." },
            { head: "Sistem membuka angkanya", sum: "1.500.000", text: "Tunai yang seharusnya ada, dari modal awal, tagihan, dan kas kecil selama shift itu." },
            { head: "Selisih diputuskan", sum: "−20.000", text: "Kasir menulis sebabnya, lalu orang lain memutuskan apakah selisih itu disetujui.", off: true },
          ].map((x) => (
            <div key={x.head} className={`min-w-0 border-t-4 pt-4 ${x.off ? "border-[var(--danger)]" : "border-[var(--tint)]"}`}>
              <h3 className={H3}>{x.head}</h3>
              <p className={`m-0 mt-2 text-[2rem] font-bold leading-none tabular-nums ${x.off ? "text-[var(--danger)]" : ""}`}>{x.sum}</p>
              <p className={`${BODY} mt-3`}>{x.text}</p>
            </div>
          ))}
        </div>
        <p className={`${BODY} mt-10 max-w-[68ch]`}><strong className="font-semibold text-[var(--label)]">Diskon besar menunggu persetujuan.</strong> Kasir dan manajer punya batas masing-masing. Diskon di atas batas menunggu persetujuan beserta alasannya.</p>
        <div className="mt-12">
          <Near items={[{ href: "/fitur/komisi-keuangan", label: "Komisi dan keuangan", why: "Yang dihitung dari pembayaran ini." }, { href: "/fitur/jadwal-booking", label: "Jadwal dan booking", why: "Menjadwalkan sesi keempat Ibu Ratna." }]} />
        </div>
      </Band>
    </>
  );
}
