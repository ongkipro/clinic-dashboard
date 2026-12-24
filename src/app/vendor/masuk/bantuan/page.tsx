import type { Metadata } from "next";
import { EntryFrame } from "../../../(auth)/entry-frame";
import { HelpCases } from "../../../(auth)/help";
import { DeretKlinikScene } from "../../_lib/scene";

export const metadata: Metadata = { title: "Tidak Bisa Masuk" };

const CASES = [
  {
    id: "lupa",
    ask: "Lupa kata sandi, atau ponsel hilang",
    answer: <p>Hubungi seorang Pemilik Platform. Ia mengajukan pemulihan, dan seorang Pemilik Platform lain menyetujuinya setelah identitas Anda diperiksa.</p>,
  },
  {
    id: "kode",
    ask: "Ponsel tidak ada, tetapi saya punya kode cadangan",
    answer: <p>Masuk dengan kata sandi, lalu pilih Pakai kode cadangan. Setelah masuk, pasang autentikator baru.</p>,
  },
  { id: "undangan", ask: "Undangan tidak bisa dibuka", answer: <p>Minta undangan baru dari Pemilik Platform. Undangan berlaku 7 hari dan hanya sekali.</p> },
] as const;

export default function VendorBantuanPage() {
  return (
    <EntryFrame
      surface="vendor"
      wide
      scene={<DeretKlinikScene className="block h-auto w-full" />}
      title="Tidak bisa masuk?"
      lead="Pilih keadaan Anda. Pemulihan akses konsol selalu dikerjakan dua orang."
      footer={<p><a href="/vendor/masuk">Kembali ke halaman Masuk</a></p>}
    >
      <HelpCases cases={CASES} />
    </EntryFrame>
  );
}
