import type { Metadata } from "next";
import Link from "next/link";
import { EntryFrame } from "../../../(auth)/entry-frame";
import { HelpCases } from "../../../(auth)/help";
import { PintuKhususScene } from "../../_lib/scene";

export const metadata: Metadata = { title: "Tidak Bisa Masuk" };

const CASES = [
  {
    id: "lupa",
    ask: "Lupa kata sandi, atau ponsel hilang tanpa kode cadangan",
    answer: (
      <ol>
        <li>Hubungi salah satu Pemilik Platform.</li>
        <li>Setelah identitas Anda diperiksa, ia mengajukan pemulihan dan Pemilik Platform lain menyetujuinya.</li>
        <li>Anda lalu menerima tautan untuk membuat kata sandi baru dan memasang autentikator baru. Tautannya berlaku 30 menit.</li>
      </ol>
    ),
  },
  {
    id: "kode",
    ask: "Ponsel hilang, kode cadangan masih ada",
    answer: <p>Masuk dengan kata sandi, lalu pilih <strong>Pakai kode cadangan</strong>. Setelah masuk, pasang autentikator baru.</p>,
  },
  { id: "undangan", ask: "Undangan tidak bisa dibuka", answer: <p>Minta undangan baru dari Pemilik Platform. Undangan berlaku 7 hari dan hanya sekali.</p> },
] as const;

export default function VendorBantuanPage() {
  return (
    <EntryFrame
      surface="vendor"
      wide
      scene={<PintuKhususScene className="block h-auto w-full" />}
      title="Tidak bisa masuk?"
      lead="Pilih kendala Anda. Pemulihan akses konsol selalu dikerjakan dua orang."
      footer={<p><Link href="/vendor/masuk" prefetch={false}>Kembali ke halaman Masuk</Link></p>}
    >
      <HelpCases cases={CASES} />
    </EntryFrame>
  );
}
