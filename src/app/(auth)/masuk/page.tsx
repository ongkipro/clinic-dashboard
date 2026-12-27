import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { getAuth } from "../../../auth/instance";
import { ResepsiPagiScene } from "../../../components/art/scenes";
import { ClinicFrame } from "../clinic-frame";
import { EntryNotice } from "../entry-notice";
import { demoUrl } from "../../klinikmu/_site";
import { deviceLook } from "../../../modules/org/sign-in-look/device";
import { afterSignIn } from "./after";
import { forgetClinicAction } from "./clinic-actions";
import { SignInForm } from "./sign-in-form";
import { StillIn } from "./still-in";
import s from "../auth.module.css";
import frame from "../entry.module.css";

export const metadata: Metadata = { title: "Masuk" };

// After accepting an invitation (UX-3) the person lands here with a confirmation.
async function Accepted({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  if (q.pulihkan === "selesai") {
    // IAM-15: after a recovery link was used (src/app/(auth)/masuk/pulihkan).
    return (
      <p className={s.success} role="status">
        Akses dipulihkan. Masuk dengan kata sandi baru, lalu pasang aplikasi autentikator yang baru.
      </p>
    );
  }
  return q.undangan === "diterima" ? (
    <p className={s.success} role="status">
      Undangan diterima. Masuk dengan email dan kata sandi baru Anda.
    </p>
  ) : null;
}

// The line under the drawing, by the time of day in WIB.
const words = (line: string) => (
  <>
    <p className={frame.line}>{line}</p>
    <p>Jadwal, pasien, kasir, dan stok dalam satu tempat.</p>
  </>
);
async function Greeting() {
  await connection();
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Jakarta" }).format(new Date()));
  return words(`Selamat ${h < 4 ? "malam" : h < 11 ? "pagi" : h < 15 ? "siang" : h < 18 ? "sore" : "malam"}.`);
}

export default async function MasukPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const demo = demoUrl();
  const look = await deviceLook();
  return (
    <ClinicFrame
      scene={<ResepsiPagiScene className="block h-auto w-full" />}
      aside={<Suspense fallback={words("Selamat datang di klinik Anda.")}><Greeting /></Suspense>}
      title="Masuk"
      lead="Gunakan akun dari undangan klinik Anda."
      footer={look ? (
          <form action={forgetClinicAction} className={frame.other}>
            <span>Bukan klinik Anda?</span>
            <button type="submit" className={s.secondary}>Pakai tampilan KlinikMu</button>
          </form>
        ) : demo && (
          <p>
            Klinik Anda belum memakai KlinikMu? <a href={demo}>Ajukan demo</a>
          </p>
        )
      }
    >
      <Suspense>
        <Accepted searchParams={searchParams} />
      </Suspense>
      <Suspense>
        <StillIn auth={getAuth} searchParams={searchParams} />
      </Suspense>
      <Suspense>
        <EntryNotice />
      </Suspense>
      {/* G-30: a person coming from an invitation returns to it (afterSignIn, INVITE_RETURN_COOKIE; HYG-AUDIT-69: the token no longer rides
          in ?undangan=). /masuk/dipulihkan is the same way for a browser that got no answer. */}
      <SignInForm next={afterSignIn} home="/masuk/dipulihkan" />
    </ClinicFrame>
  );
}
