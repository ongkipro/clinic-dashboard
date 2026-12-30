// /fitur/rekam-medis: one sheet that four people continue, and what happens to a mistake after the signature. Signed notes are versioned
// (corrections within 48 h add a version, later an addendum; 0169), photo views are logged (media_view, media_compared), consent is signed on the screen.
import alergiHp from "../gambar/alergi-hp.webp";
import alergi from "../gambar/alergi.webp";
import { DRAWING, Dot, Outline } from "../../(app)/pemeriksaan/point-map";
import { Band, BODY, DemoButton, Exhibit, H2, H3, Near, PageHead, Pick, Shot, Waits } from "../_parts";

const SHEET = [
  { who: "Beauty consultant", tone: "f4", wrote: "Kulit kusam dan bekas jerawat di pipi. Alergi klindamisin. Sedang minum pil KB.", why: "Pasien cukup bercerita satu kali. Dokter membuka lembar yang sudah terisi." },
  { who: "Dokter", tone: "f3", wrote: "Hiper\u00adpigmentasi pasca\u00adinflamasi. Rencana: chemical peeling, evaluasi setelah satu sesi.", why: "Obat yang namanya cocok dengan alergi pasien diberi peringatan saat resep ditulis." },
  { who: "Pasien", tone: "f2", wrote: "Setuju menjalani chemical peeling. Tanda tangan di layar.", why: "Bila pasien menolak, penolakannya dicatat dan tindakan itu keluar dari tagihan." },
  { who: "Perawat", tone: "f1", wrote: "Tindakan selesai pukul 14.20. Satu ampul dipakai, kulit sedikit kemerahan.", why: "Tindakan baru bisa dimulai setelah pemeriksaan, persetujuan, dan pembayaran lengkap, kecuali perbaikan gratis atau tambahan yang sudah diizinkan." },
];

const Line = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <div className="grid grid-cols-1 gap-0.5 border-t border-[var(--border)] py-3 @min-[26em]:grid-cols-[8.5rem_minmax(0,1fr)]">
    <dt className="text-[var(--label-2)]">{k}</dt>
    <dd className="m-0 font-medium">{children}</dd>
  </div>
);
const Version = ({ head, by, plan, last }: { head: string; by: string; plan: React.ReactNode; last: [string, string] }) => (
  <dl className="m-0 text-[1.0625rem] leading-snug">
    <Line k="Catatan">{head}</Line>
    <Line k="Ditandatangani">{by}</Line>
    <Line k="Rencana">{plan}</Line>
    <Line k={last[0]}>{last[1]}</Line>
  </dl>
);

const POINTS = [
  { n: 1, x: 350, y: 560, kind: "Keluhan", text: "Komedo di pipi kanan" },
  { n: 2, x: 650, y: 560, kind: "Keluhan", text: "Bekas jerawat di pipi kiri" },
  { n: 3, x: 500, y: 250, kind: "Pemeriksaan", text: "Kulit kering di dahi" },
] as const;

export function Rekam() {
  return (
    <>
      <PageHead
        title="Dokter tahu riwayat pasien sebelum mulai bertanya"
        lead="Peringatan alergi muncul sebelum keluhan dan rencana perawatan. Dokter, perawat, dan apoteker melihat peringatan yang sama."
        up={{ label: "Fitur", href: "/fitur", here: "Rekam medis" }}
        aside={<Shot eager pic={alergi} phone={alergiHp} name="Bagian atas lembar pemeriksaan" alt="Peringatan alergi klindamisin berwarna merah, lalu obat yang sedang dipakai pasien" />}
      >
        <DemoButton />
      </PageHead>

      <Band labelledBy="h-lembar">
        <h2 id="h-lembar" className={`${H2} max-w-[24ch]`}>Satu lembar, dilanjutkan empat orang</h2>
        <ol className="m-0 mt-10 grid list-none grid-cols-1 gap-7 p-0 @min-[56em]:gap-3">
          {SHEET.map((s) => (
            <li key={s.who} className="grid min-w-0 grid-cols-1 items-center gap-x-12 gap-y-2 @min-[56em]:py-2 @min-[56em]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
              <div className={`${s.tone} min-w-0 rounded-[var(--radius-panel)] border border-[var(--border)] border-l-8 border-l-[var(--c)] bg-[var(--surface)] px-5 py-4 @min-[40em]:grid @min-[40em]:grid-cols-[10rem_minmax(0,1fr)] @min-[40em]:gap-5`}>
                <h3 className="m-0 text-[1.0625rem] font-semibold text-[var(--c)]">{s.who}</h3>
                <p className="m-0 mt-1 text-[1.125rem] leading-relaxed @min-[40em]:mt-0">{s.wrote}</p>
              </div>
              <p className={`${BODY} pl-5 @min-[56em]:pl-0`}>{s.why}</p>
            </li>
          ))}
        </ol>
        <p className="m-0 mt-5 text-[0.9375rem] text-[var(--label-2)]">Isi lembar ini hanya contoh.</p>
      </Band>

      <Band ground="pale" labelledBy="h-keliru">
        <div className="grid grid-cols-1 items-start gap-10 @min-[56em]:grid-cols-2 @min-[56em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-keliru" className={H2}>Kalau ada yang keliru setelah tanda tangan</h2>
            <p className={`${BODY} mt-4 max-w-[60ch]`}>Catatan yang sudah ditandatangani tidak bisa ditimpa. Dalam 48 jam, dokter menulis koreksi beserta alasannya, dan koreksi itu menjadi versi baru. Setelah itu, tambahan ditulis sebagai adendum yang ditandatangani. Versi pertama tetap bisa dibaca.</p>
          </div>
          <Exhibit name="Dua versi dari satu catatan">
            <Pick
              id="versi"
              start={1}
              legend="Lihat catatan tanggal 12 Januari"
              options={[
                { label: "Versi 1", view: <Version head="Pemeriksaan pertama" by="dr. Larasati, 12 Januari, 14.05" plan="Evaluasi setelah 2 minggu" last={["Status", "Diganti versi 2, tetap bisa dibaca"]} /> },
                { label: "Versi 2", view: <Version head="Koreksi dari versi 1" by="dr. Larasati, 12 Januari, 16.40" plan={<>Evaluasi setelah <s className="font-normal text-[var(--label-2)]">2 minggu</s> 4 minggu</>} last={["Alasan", "Salah menulis jarak kunjungan"]} /> },
              ]}
            />
          </Exhibit>
        </div>
      </Band>

      <Band labelledBy="h-foto">
        <div className="grid grid-cols-1 items-center gap-10 @min-[56em]:grid-cols-2 @min-[56em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-foto" className={H2}>Titik dan foto tersimpan per kunjungan, dan yang membukanya tercatat</h2>
            <p className={`${BODY} mt-4 max-w-[60ch]`}>Titik di gambar wajah menandai letak keluhan dan temuan. Foto klinis dua kunjungan dapat dibuka berdampingan, supaya dokter dan pasien membicarakan foto yang sama. Log Audit mencatat siapa yang membuka lembar dan foto, dan kapan.</p>
            <h3 className={`${H3} mt-8`}>Yang tetap menjadi tugas dokter</h3>
            <p className={`${BODY} mt-1.5 max-w-[60ch]`}>KlinikMu mencatat dan mengingatkan. Diagnosis dan pilihan perawatan tidak diambil alih.</p>
            <div className="mt-6"><Waits>KlinikMu belum mengirim data ke SATUSEHAT. Sambungannya belum selesai dibuat, dan klinik juga memerlukan akses resmi.</Waits></div>
          </div>
          <div className="min-w-0 @min-[56em]:order-first">
            <Exhibit name="Peta titik satu kunjungan">
              <div className="mx-auto max-w-[20rem]">
                <svg viewBox="0 0 1000 1000" role="img" aria-label="Wajah depan: 3 titik" className={DRAWING}>
                  <Outline template="face_front" />
                  {POINTS.map((p) => <Dot key={p.n} n={p.n} x={p.x} y={p.y} />)}
                </svg>
              </div>
              <ol className="m-0 mt-4 list-none p-0 text-[1.0625rem] leading-snug">
                {POINTS.map((p) => (
                  <li key={p.n} className="grid grid-cols-[1.5rem_minmax(0,1fr)] items-baseline gap-x-2 border-t border-[var(--border)] py-2">
                    <span className="font-semibold tabular-nums text-[var(--tint-ink)]">{p.n}</span>
                    <span className="min-w-0">
                      <span className="text-[var(--label-2)]">{p.kind}</span>{" "}
                      <span className="font-medium">{p.text}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <p className="m-0 mt-4 border-t border-[var(--border)] pt-3 text-[1.0625rem] leading-snug">Dibuka dr. Larasati, 9 Maret, 10.12. <span className="text-[var(--label-2)]">Tercatat di Log Audit.</span></p>
            </Exhibit>
          </div>
        </div>
        <div className="mt-14">
          <Near items={[{ href: "/keamanan", label: "Keamanan", why: "Siapa yang boleh membuka rekam medis." }, { href: "/fitur/stok-apotek", label: "Stok dan apotek", why: "Resep dan bahan setelah dokter menandatangani." }]} />
        </div>
      </Band>
    </>
  );
}
