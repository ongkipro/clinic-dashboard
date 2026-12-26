// App host root ("/", PR-84 / PR-86 / 19 §2.18): resolves the active session & role
// context and sends staff straight to their role's landing page (or to /masuk,
// /aktifkan-2fa, /terkunci when a session gate applies). Keeps a static Suspense shell
// so cacheComponents builds cleanly and renders no tenant data.
// An account without a usable role or branch has no landing page: it gets (auth)/no-role.tsx.
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { loadShell } from "../components/shell/data";
import { landingFor } from "../components/shell/nav";
import { LoadingList } from "../components/ui/states";
import { FIRST_MINUTE_COOKIE } from "../lib/first-minute";
import { APP_ICONS } from "../lib/icons";
import { NoRole } from "./(auth)/no-role";

export const instant = false;
export const metadata: Metadata = { robots: { index: false, follow: false }, ...APP_ICONS };

async function HomeGate() {
  await connection();
  if (!process.env.AUTH_DATABASE_URL || !process.env.APP_DATABASE_URL) {
    return (
      <main className="mx-auto grid w-full max-w-[560px] gap-4 p-4">
        <p>KlinikMu</p>
      </main>
    );
  }
  const data = await loadShell();
  if (data.kind === "redirect") redirect(data.to);
  if (data.kind === "blocked") return <NoRole />;
  // The first minute after an invitation: a new Owner has Persiapan klinik on Ringkasan, every other role Mulai di Sini.
  if (data.context.role !== "owner" && (await cookies()).get(FIRST_MINUTE_COOKIE)?.value === "1") redirect("/saya/mulai");
  redirect(landingFor(data.context.role).href);
}

export default async function Home() {
  await connection();
  return (
    <Suspense
      fallback={
        <main className="mx-auto grid w-full max-w-[560px] gap-4 p-4">
          <LoadingList rows={4} label="Memuat" />
        </main>
      }
    >
      <HomeGate />
    </Suspense>
  );
}
