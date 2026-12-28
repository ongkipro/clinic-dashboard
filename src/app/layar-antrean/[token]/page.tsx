// Layar Antrean (19:56, NAV-8; T-048): a paired display device, not a staff session. The token in the
// path is the device's credential (only its hash is stored); the feed carries numbers and room names only,
// never a patient name (fixed rule), for the display's own branch. Refreshes every 5 seconds; no promo
// slideshow. A revoked or unknown token shows one neutral message.
import { TvMinimal } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { appPool } from "../../../modules/org/context/store";
import { CLINIC_ICONS } from "../../../lib/icons";
import { displayFeed } from "../../../modules/visits/queue/queue";
import { Refresh } from "./refresh";

export const instant = false;
export const metadata: Metadata = { title: "Layar Antrean", robots: { index: false, follow: false }, referrer: "no-referrer", icons: CLINIC_ICONS };

// Sizes follow the screen, whatever its width or height, so every number can be read from the chairs and nothing falls off a TV that
// cannot scroll (--tall is less when many numbers are called). A number never breaks: a prefix of two or three letters takes the
// smaller size.
const HEAD = "m-0 text-[clamp(1.25rem,var(--head),3rem)] leading-tight";
const WAIT = "text-[clamp(1.25rem,2.5vw,3rem)] leading-snug";
const NUMBER = "text-[clamp(min(5rem,20vw),min(var(--wide),var(--tall)),20rem)]";
const LONG_NUMBER = "text-[clamp(min(3.5rem,14vw),min(var(--wide)*0.7,var(--tall)),14rem)]";
const ROOM = "min-w-0 text-[clamp(min(2.5rem,9vw),var(--room),8rem)] leading-tight [overflow-wrap:anywhere]";
const card = "rounded-[var(--radius-group)] bg-[var(--surface)]";

async function Screen({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const feed = await displayFeed(await appPool(), token);
  if (!feed) {
    return (
      <main className={`grid min-h-dvh place-content-center gap-3 bg-[var(--bg-grouped)] p-8 text-center ${WAIT}`}>
        <TvMinimal aria-hidden="true" strokeWidth={1.25} className="mx-auto size-[4em] text-[var(--tint)]" />
        <h1 className="m-0 text-[1em] font-semibold">Layar ini belum dipasangkan atau sudah dicabut.</h1>
        <p className="m-0 text-[var(--label-2)]">Buka Antrean › Layar TV di komputer staf, lalu pasangkan layar ini lagi.</p>
      </main>
    );
  }
  const portrait = feed.orientation === "portrait";
  const [first, ...rest] = feed.current;
  const size = portrait
    ? "[--wide:22vw] [--tall:18vh] [--room:min(8vw,6vh)] [--row:min(7vw,4.5vh)] [--side:min(4vw,2.5vh)] [--next:min(7vw,5vh)] [--head:min(4vw,3vh)]"
    : `[--wide:16vw] ${rest.length > 2 ? "[--tall:20vh]" : "[--tall:28vh]"} [--room:min(6vw,7vh)] [--row:min(3.4vw,5.5vh)] [--side:min(1.7vw,3vh)] [--next:min(4.2vw,7vh)] [--head:min(2.5vw,4vh)]`;
  return (
    <main aria-label={`Antrean ${feed.branch}`}
      className={`${size} grid min-h-dvh grid-cols-[minmax(0,1fr)] content-start gap-[clamp(1rem,2.5vh,2rem)] bg-[var(--bg-grouped)] p-[clamp(1rem,2.5vw,3rem)] ${portrait ? "" : "min-[700px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"}`}>
      <header className={`flex flex-wrap items-center justify-between gap-x-8 gap-y-3 ${HEAD} ${portrait ? "" : "min-[700px]:col-span-2"}`}>
        <h1 className="m-0 min-w-0 text-[1em] font-bold [overflow-wrap:anywhere]">{feed.branch}</h1>
        <Refresh voice={feed.voice} current={first ? `${first.number} ${first.room}` : ""} now={new Date().getTime()} tz={feed.timezone} />
      </header>
      <section aria-labelledby="dipanggil" className="grid min-w-0 content-start gap-[clamp(0.75rem,1.5vh,1.25rem)]">
        <h2 id="dipanggil" className={`${HEAD} text-[var(--label-2)]`}>Dipanggil</h2>
        {!first ? <p className={`m-0 ${WAIT}`}>Belum ada panggilan.</p> : (
          <ol className={`m-0 grid min-w-0 list-none gap-[clamp(0.5rem,1.2vh,1rem)] p-0 ${portrait ? "" : "min-[700px]:grid-cols-2"}`} aria-live="polite">
            <li className={`flex min-w-0 flex-wrap items-baseline gap-x-[2.5vw] ${card} px-[clamp(1rem,2vw,2.5rem)] py-[clamp(0.75rem,2vh,2rem)] text-[var(--tint)] ${portrait ? "" : "min-[700px]:col-span-2"}`}>
              <span className={`whitespace-nowrap font-bold leading-none tabular-nums ${first.number.length > 5 ? LONG_NUMBER : NUMBER}`}>{first.number}</span>
              <span className={ROOM}>{first.room}</span>
            </li>
            {rest.map((c, i) => (
              <li key={`${c.number}-${i}`} className={`flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 ${card} px-[clamp(1rem,1.2vw,1.5rem)] py-[clamp(0.5rem,1.2vh,1rem)]`}>
                <span className="whitespace-nowrap text-[clamp(2rem,var(--row),5rem)] font-bold leading-tight tabular-nums">{c.number}</span>
                <span className="min-w-0 text-[clamp(1.25rem,var(--side),2.75rem)] leading-tight [overflow-wrap:anywhere]">{c.room}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section aria-labelledby="berikutnya" className="grid min-w-0 content-start gap-[clamp(0.75rem,1.5vh,1.25rem)]">
        <h2 id="berikutnya" className={`${HEAD} text-[var(--label-2)]`}>Berikutnya</h2>
        {feed.next.length === 0 ? <p className={`m-0 ${WAIT}`}>Tidak ada yang menunggu.</p> : (
          <ol className={`m-0 grid list-none gap-[clamp(0.5rem,1.2vh,1rem)] p-0 ${portrait ? "min-[700px]:grid-cols-3" : ""}`}>
            {feed.next.map((n) => (
              <li key={n} className={`${card} whitespace-nowrap px-[clamp(1rem,2vw,2rem)] py-[clamp(0.5rem,1.2vh,1rem)] text-[clamp(2rem,var(--next),6rem)] font-semibold leading-tight tabular-nums`}>{n}</li>
            ))}
          </ol>
        )}
      </section>
    </main>
  );
}

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  return (
    <Suspense fallback={<main className="grid min-h-dvh place-items-center bg-[var(--bg-grouped)]"><p className={`m-0 ${WAIT}`}>Memuat antrean…</p></main>}>
      <Screen params={params} />
    </Suspense>
  );
}
