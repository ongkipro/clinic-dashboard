import type { Metadata } from "next";
import { PintuKhususScene } from "../../../../components/art/scenes";
import { formatPhone } from "../../../../lib/phone";
import { siteIdentity } from "../../../klinikmu/_shell";
import { demoUrl } from "../../../klinikmu/_site";
import { EntryFrame } from "../../entry-frame";
import { type HelpCase, HelpCases } from "../../help";
import s from "../../auth.module.css";

export const metadata: Metadata = { title: "Tidak Bisa Masuk" };

export default async function BantuanPage() {
  const { phone, email } = await siteIdentity(); // a placeholder of the vendor profile is left out
  const demo = demoUrl();
  const cases: HelpCase[] = [
    {
      id: "staf",
      ask: "Lupa kata sandi, atau ponsel hilang (staf)",
      answer: (
        <>
          <p>Owner klinik Anda yang memulihkan akses.</p>
          <ol>
            <li>Temui Owner dan bawa KTP.</li>
            <li>Owner membuka Staf, memilih nama Anda, lalu Pulihkan Akses.</li>
            <li>Buka tautan dari Owner, lalu buat kata sandi baru. Tautannya berlaku 30 menit.</li>
          </ol>
        </>
      ),
    },
    {
      id: "owner",
      ask: "Saya Owner",
      answer: (
        <>
          <p>Hubungi KlinikMu dari nomor atau email yang tercatat di kontrak. Dua orang dari tim kami memeriksa identitas Anda lewat panggilan video sebelum akses dibuka.</p>
          {phone || email ? (
            <p>
              {phone && <a href={`tel:${phone.replace(/[^+\d]/g, "")}`}>{formatPhone(phone)}</a>}
              {phone && email && " · "}
              {email && <a href={`mailto:${email}`}>{email}</a>}
            </p>
          ) : (
            <p>Nomornya ada di kontrak Anda.</p>
          )}
        </>
      ),
    },
    {
      id: "kode",
      ask: "Ponsel tidak ada, tetapi saya punya kode cadangan",
      answer: <p>Masuk dengan kata sandi, lalu pilih Pakai kode cadangan. Setelah masuk, pasang autentikator baru.</p>,
    },
    {
      id: "undangan",
      ask: "Undangan tidak bisa dibuka",
      answer: <p>Minta undangan baru dari orang yang mengundang Anda. Undangan berlaku 7 hari dan hanya sekali.</p>,
    },
    {
      id: "dicuri",
      ask: "Ponsel hilang atau dicuri",
      answer: <p>Minta Owner mengakhiri semua sesi Anda sekarang juga. Setelah itu akses Anda dipulihkan seperti di atas.</p>,
    },
    ...(demo
      ? [{ id: "baru", ask: "Klinik saya belum memakai KlinikMu", answer: <a className={s.secondaryButton} href={demo}>Ajukan Demo</a> }]
      : []),
  ];
  return (
    <EntryFrame
      wide
      scene={<PintuKhususScene className="block h-auto w-full" />}
      title="Tidak bisa masuk?"
      lead="Pilih keadaan Anda. Akses hanya dibuka oleh orang yang mengenal Anda, supaya data pasien aman."
      footer={<p><a href="/masuk">Kembali ke halaman Masuk</a></p>}
    >
      <HelpCases cases={cases} />
    </EntryFrame>
  );
}
