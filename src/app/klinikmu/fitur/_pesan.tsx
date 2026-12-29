// /fitur/pesan-pasien: the work list of today, one person's way from a question to the second visit, and a promotion followed to the payment.
// Messages are not sent while the WHATSAPP_* settings are empty, as deploy/production/compose.yaml leaves them: the team calls from the list.
import paketHp from "../gambar/paket-hp.webp";
import paket from "../gambar/paket.webp";
import tindakHp from "../gambar/tindak-lanjut-hp.webp";
import tindak from "../gambar/tindak-lanjut.webp";
import { Band, BODY, DemoButton, Exhibit, H2, H3, Near, PageHead, Pick, Shot, Waits } from "../_parts";

const WAY = [
  { at: "Senin", who: "Staf CS", text: "Calon pasien bertanya soal bekas jerawat lewat Instagram. CS mencatatnya sebagai lead, yaitu calon pasien yang perlu dibalas, lengkap dengan petugas dan batas waktunya." },
  { at: "Selasa", who: "Resepsionis", text: "Mengubah pertanyaan itu menjadi janji konsultasi. Data calon pasien tidak perlu diketik ulang." },
  { at: "Sabtu", who: "Dokter", text: "Memeriksa. Pasien membeli paket empat sesi, dan sesi pertama langsung dikerjakan." },
  { at: "Pekan depannya", who: "Perawat", text: "Pada hari yang ditetapkan dokter, perawat menelepon dan menanyakan keadaan kulitnya dengan daftar pertanyaan yang sudah ada. Bila ada tanda bahaya, jawabannya menjadi keluhan yang harus ditangani." },
  { at: "Bulan berikutnya", who: "Beauty consultant", text: "Melihat namanya di daftar: masih punya tiga sesi, belum punya janji. Ia menelepon dan menawarkan tanggal." },
];
const CARD = [["Lead", "Bekas jerawat, dari Instagram"], ["Janji", "Konsultasi, Sabtu pukul 10.00"], ["Paket", "4 sesi, sisa 3"], ["Kabar", "Kemerahan sudah hilang"], ["Berikutnya", "3 sesi menunggu tanggal"]];

// One person's card on day `day`: what was written so far, and what is still open.
const Patient = ({ day }: { day: number }) => (
  <Exhibit name="Catatan satu orang">
    <p className="m-0 text-[1.375rem] font-bold tracking-tight">Ibu Nia</p>
    <dl className="m-0 mt-3">
      {CARD.map(([k, v], i) => (
        <div key={k} className={`grid grid-cols-1 gap-x-4 border-t border-[var(--border)] px-3 py-3 text-[1.0625rem] @min-[18em]:grid-cols-[6.5rem_minmax(0,1fr)] ${i === day ? "bg-[var(--tint-soft)] text-[var(--tint-ink)]" : ""}`}>
          <dt className={i === day ? "" : "text-[var(--label-2)]"}>{k}</dt><dd className={i > day ? "m-0 text-[var(--label-2)]" : "m-0 font-semibold"}>{i > day ? "belum ada" : v}</dd>
        </div>
      ))}
    </dl>
  </Exhibit>
);
const STEPS: [string, number, string][] = [["Bertanya", 40, "w-full"], ["Membuat janji", 18, "w-[45%]"], ["Datang", 14, "w-[35%]"], ["Membayar", 9, "w-[22.5%]"]];

export function Pesan() {
  return (
    <>
      <PageHead
        title="Tim tahu siapa yang perlu dihubungi hari ini"
        lead="Ada pasien yang masih punya sesi, tetapi belum punya janji berikutnya. Daftar ini menunjukkan namanya, sisa sesinya, dan sampai kapan paketnya berlaku."
        up={{ label: "Fitur", href: "/fitur", here: "Pasien kembali" }}
        aside={<Shot eager pic={paket} phone={paketHp} name="Paket yang belum dijadwalkan" alt="Tiga pasien dengan sisa sesi paket, masa berlaku, dan tanda sudah waktunya datang" />}
      >
        <DemoButton />
      </PageHead>

      <Band labelledBy="h-jalan">
        <h2 id="h-jalan" className={`${H2} max-w-[26ch]`}>Dari satu pertanyaan sampai kunjungan kedua</h2>
        <div className="mt-8">
          <Pick
            id="hari"
            legend="Pilih harinya"
            options={WAY.map((w, i) => ({
              label: w.at,
              view: (
                <div className="grid grid-cols-1 items-start gap-6 @min-[56em]:grid-cols-2 @min-[56em]:gap-14">
                  <div className="min-w-0 @min-[56em]:pt-4">
                    <h3 className="m-0 text-[1.625rem] font-bold leading-tight tracking-tight">{w.who}</h3>
                    <p className="m-0 mt-3 max-w-[54ch] text-[1.1875rem] leading-relaxed text-[var(--label-2)]">{w.text}</p>
                  </div>
                  <Patient day={i} />
                </div>
              ),
            }))}
          />
        </div>
      </Band>

      <Band ground="pale" labelledBy="h-hubungi">
        <div className="grid grid-cols-1 items-center gap-10 @min-[56em]:grid-cols-2 @min-[56em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-hubungi" className={H2}>Setiap nama punya batas waktu</h2>
            <p className={`${BODY} mt-4 max-w-[60ch]`}>Yang terlambat ada di urutan teratas. Nomor telepon pasien disamarkan. Siapa pun yang membukanya tercatat di Log Audit.</p>
            <div className="mt-6"><Waits>WhatsApp belum bisa dikirim dari KlinikMu. Pengingat dan kampanye bisa disiapkan, dan baru terkirim setelah akun WhatsApp resmi klinik Anda terhubung. Sampai saat itu, tim menelepon dari daftar.</Waits></div>
          </div>
          <Shot pic={tindak} phone={tindakHp} name="Tindak Lanjut" alt="Daftar Tindak Lanjut dengan dua pasien yang terlambat dihubungi, alasan, tanggal, dan tombol Tampilkan Nomor" />
        </div>
      </Band>

      <Band labelledBy="h-promo">
        <div className="grid grid-cols-1 items-center gap-10 @min-[56em]:grid-cols-2 @min-[56em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-promo" className={H2}>Promo ramai atau promo laku?</h2>
            <p className={`${BODY} mt-4 max-w-[60ch]`}>Empat puluh orang bertanya, sembilan membayar. Laporan menghitungnya untuk setiap kampanye dan sumber, dari pertanyaan pertama sampai pembayaran.</p>
            <h3 className={`${H3} mt-8`}>Kode promo berhenti saat kuotanya habis</h3>
            <p className={`${BODY} mt-1.5 max-w-[60ch]`}>Setiap kode punya kuota, masa berlaku, dan syarat. Kasir tidak perlu mengingatnya.</p>
          </div>
          <div className="min-w-0 @min-[56em]:order-first">
            <Exhibit name="Satu promo selama sebulan">
              <dl className="m-0 grid grid-cols-1 gap-4">
                {STEPS.map(([what, n, w]) => (
                  <div key={what}>
                    <div className="flex items-baseline justify-between gap-4"><dt className="text-[1.0625rem] font-medium">{what}</dt><dd className="m-0 text-[1.375rem] font-bold tabular-nums">{n}</dd></div>
                    <div aria-hidden="true" className="mt-1 h-4 rounded-[4px] bg-[var(--surface-2)]"><div className={`${w} h-full rounded-[4px] bg-[var(--tint)]`} /></div>
                  </div>
                ))}
              </dl>
            </Exhibit>
          </div>
        </div>
        <div className="mt-14">
          <Near items={[{ href: "/situs-klinik", label: "Situs klinik", why: "Tempat calon pasien mengenal klinik Anda." }, { href: "/fitur/kasir-paket", label: "Kasir dan paket", why: "Cara sisa sesi dihitung." }]} />
        </div>
      </Band>
    </>
  );
}
