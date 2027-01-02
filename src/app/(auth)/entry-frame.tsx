// The one frame of every way in, on both hosts (ACCOUNT-FLOWS.md 7): sign-in, code, authenticator, invitation, recovery, help. The drawing is
// decoration and comes from the page: on the console always from vendor/_lib/scene.tsx (tests/vendor/scene-csp.test.ts).
import { Shield } from "lucide-react";
import type { CSSProperties } from "react";
import { clinicInitials } from "../../components/templates/person";
import appSvg from "../../lib/icons/app.svg";
import { PRODUCT } from "../../lib/product";
import s from "./entry.module.css";

export type EntrySurface = "app" | "vendor";
const WORDS = {
  app: { sub: null, line: "Selamat datang di klinik Anda.", more: "Jadwal, pasien, kasir, dan stok dalam satu tempat." },
  vendor: { sub: "Konsol Pengelola", line: `Untuk tim ${PRODUCT}.`, more: "Klinik, tagihan, dan dukungan dalam satu tempat." },
} as const;

/** `title` and `lead` stand above the children; a step whose title changes in the browser leaves them out and renders EntryHead itself.
 *  `clinic`: name, colour and logo of the clinic this browser belongs to (clinic-frame.tsx), never on the console.
 *  `aside` replaces the two lines under the drawing (from 1024 px). `footer`: the quiet links under a hairline. `wide`: for reading. */
export type EntryClinic = { name: string; accent: string | null; logo: string | null };
export function EntryFrame({ surface = "app", clinic: given, room, scene, title, lead, aside, footer, wide, children }: { surface?: EntrySurface; clinic?: EntryClinic | null; room?: boolean; scene: React.ReactNode; title?: string; lead?: React.ReactNode; aside?: React.ReactNode; footer?: React.ReactNode; wide?: boolean; children: React.ReactNode }) {
  const { sub, line, more } = WORDS[surface];
  const clinic = surface === "app" ? given : null;
  return (
    <main className={room ? `${s.frame} ${s.room}` : s.frame} style={clinic?.accent ? ({ "--tint": clinic.accent } as CSSProperties) : undefined}>
      <div className={s.side}>
        <p className={s.mark}>
          {clinic?.logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- a small picture behind the clinic's key; the image optimiser would keep a copy
            <img className={s.markLogo} src={clinic.logo} alt="" />
          ) : clinic || surface === "vendor" ? (
            <span className={s.markIcon} aria-hidden="true">
              {clinic ? clinicInitials(clinic.name) : <Shield strokeWidth={2} />}
            </span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- a fixed small drawing; the image optimiser has nothing to do here
            <img src={appSvg.src} width={32} height={32} alt="" className={s.markApp} />
          )}
          <span className={s.markName}>
            {clinic?.name ?? PRODUCT}
            {clinic ? <small>memakai {PRODUCT}</small> : sub && <small>{sub}</small>}
          </span>
        </p>
        <div className={room ? s.scene : `${s.scene} rise`}>{scene}</div>
        <div className={s.words}>
          {aside ?? (
            <>
              <p className={s.line}>{line}</p>
              <p>{more}</p>
            </>
          )}
        </div>
      </div>
      <div className={s.panel}>
        <div className={wide ? `${s.column} ${s.wide}` : s.column}>
          {title && <EntryHead title={title} lead={lead} />}
          {children}
          {footer && <div className={s.foot}>{footer}</div>}
        </div>
      </div>
    </main>
  );
}

export function EntryHead({ title, lead }: { title: string; lead?: React.ReactNode }) {
  return (
    <div className={s.head}>
      <h1 className={s.title}>{title}</h1>
      {lead && <p className={s.lead}>{lead}</p>}
    </div>
  );
}

/** Where the person is in a way of several steps. `at` counts from 0. */
export function EntrySteps({ steps, at }: { steps: readonly string[]; at: number }) {
  return (
    <ol className={s.steps} aria-label={`Langkah ${at + 1} dari ${steps.length}`}>
      {steps.map((step, i) => (
        <li key={step} data-done={i < at || undefined} aria-current={i === at ? "step" : undefined}>
          {step}
        </li>
      ))}
    </ol>
  );
}
