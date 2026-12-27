import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PintuKhususScene } from "../../../../components/art/scenes";
import { formatPhone } from "../../../../lib/phone";
import { siteIdentity } from "../../../klinikmu/_shell";
import { demoUrl } from "../../../klinikmu/_site";
import { deviceLook } from "../../../../modules/org/sign-in-look/device";
import { ClinicFrame } from "../../clinic-frame";
import { type HelpCase, HelpCases } from "../../help";
import s from "../../entry.module.css";

export const metadata: Metadata = { title: "Tidak Bisa Masuk" };

export default async function BantuanPage() {
  await connection();
  const { phone, email } = await siteIdentity(); // a placeholder of the vendor profile is left out
  const demo = (await deviceLook()) ? null : demoUrl(); // a clinic's own page sells nothing
  const cases: HelpCase[] = [
    {
      id: "staf",
      ask: "Lupa kata sandi, atau ponsel hilang tanpa kode cadangan",
      answer: (
        <>
          <p>Owner klinik Anda yang memulihkan akses.</p>
          <ol>
            <li>Temui Owner dan bawa KTP.</li>
            <li>Owner membuka <strong>Staf</strong>, memilih nama Anda, lalu <strong>Pulihkan Akses</strong>.</li>
            <li>Buka tautan dari Owner, buat kata sandi baru, lalu pasang autentikator baru bila diminta. Tautannya berlaku 30 menit.</li>
          </ol>
          <p><strong>Ponsel dicuri?</strong> Minta Owner sekarang juga membuka <strong>Staf</strong>, memilih nama Anda, lalu mengakhiri semua sesi di <strong>Sesi Aktif</strong>.</p>
        </>
      ),
    },
    {
      id: "owner",
      ask: "Saya Owner, dan tidak bisa masuk",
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
      ask: "Ponsel hilang, kode cadangan masih ada",
      answer: <p>Masuk dengan kata sandi, lalu pilih <strong>Pakai kode cadangan</strong>. Setelah masuk, pasang autentikator baru.</p>,
    },
    {
      id: "undangan",
      ask: "Undangan tidak bisa dibuka",
      answer: <p>Minta undangan baru dari orang yang mengundang Anda. Undangan berlaku 7 hari dan hanya sekali.</p>,
    },
  ];
  return (
    <ClinicFrame
      wide
      scene={<PintuKhususScene className="block h-auto w-full" />}
      aside={<><p className={s.line}>Kami bantu Anda masuk lagi.</p><p>Data klinik yang sudah disimpan tetap ada.</p></>}
      title="Tidak bisa masuk?"
      lead="Pilih kendala Anda. Akses hanya dibuka oleh orang yang mengenal Anda, supaya data pasien aman."
      footer={
        <>
          <p><Link href="/masuk" prefetch={false}>Kembali ke halaman Masuk</Link></p>
          {demo && <p>Klinik Anda belum memakai KlinikMu? <a href={demo}>Ajukan demo</a></p>}
        </>
      }
    >
      <HelpCases cases={cases} />
    </ClinicFrame>
  );
}
