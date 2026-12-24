// Sign-in of the console (SEC-21): the vendor host's own auth API and cookies. A clinic
// session is never accepted here, and this session is never accepted by the clinic app.
import type { Metadata } from "next";
import { EntryFrame } from "../../(auth)/entry-frame";
import { SignInForm } from "../../(auth)/masuk/sign-in-form";
import { DeretKlinikScene } from "../_lib/scene";
import s from "../../(auth)/auth.module.css";

export const metadata: Metadata = { title: "Masuk" };

// HYG-AUDIT-50: after accepting a team invitation the person lands here with a confirmation (as the clinic /masuk); IAM-15 the same after a
// recovery link.
const DONE = {
  undangan: "Undangan diterima. Masuk dengan email dan kata sandi baru Anda.",
  pulihkan: "Akses dipulihkan. Masuk dengan kata sandi baru, lalu pasang aplikasi autentikator yang baru.",
} as const;

export default async function VendorMasukPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const done = q.undangan === "diterima" ? DONE.undangan : q.pulihkan === "selesai" ? DONE.pulihkan : null;
  return (
    <EntryFrame
      surface="vendor"
      scene={<DeretKlinikScene className="block h-auto w-full" />}
      title="Masuk"
      lead="Setelah kata sandi, masukkan kode dari aplikasi autentikator."
      // IAM-15: no self-service recovery; the help page names who gives access back.
      footer={<p><a href="/vendor/masuk/bantuan">Tidak bisa masuk?</a></p>}
    >
      {done && (
        <p className={s.success} role="status">
          {done}
        </p>
      )}
      <SignInForm base="/vendor/api/auth" home="/vendor" verify="/vendor/verifikasi" help="/vendor/masuk/bantuan" />
    </EntryFrame>
  );
}
