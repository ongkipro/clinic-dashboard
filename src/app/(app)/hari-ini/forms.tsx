"use client";
// Hari Ini forms (UX-6, PR-7, T-047): Pasien Datang (enabled from two hours before the appointment) and
// Tutup Kunjungan (disabled with the blocker named, a confirm step before closing). Every write form posts its
// rendered context (HYG-009 B2-1) and a per-mount idempotency key (a retry replays; a remount after an answer
// gets a new key). Refresh re-renders the board every 30 s (19:39 "Papan Klinik (live)"; same pattern as the
// queue display).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { PASSIVE_COOKIE } from "../../../auth/policy";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { checkInAction, closeVisitAction, type VisitState } from "./actions";

const hintCls = "m-0 text-xs text-muted-foreground";

function Notice({ s }: { s: VisitState }) {
  return (
    <>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
      {s.ok && <p role="status" className="m-0 text-[var(--success)]">{s.ok}</p>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// The board is a server render: refresh it while it is visible (a check-in in another tab shows up without a reload).
// A refresh with no pointer or key input since the previous one carries PASSIVE_COOKIE, so an unattended screen still
// idle-locks (IAM-7 120 s, SET-35); the cookie is cleared when the refresh settles (a click meanwhile only counts less).
const passive = (on: boolean) => {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${PASSIVE_COOKIE}=${on ? "1; max-age=60" : "; max-age=0"}; path=/; samesite=strict${secure}`;
};
const INPUT = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
export function Refresh({ every = 30_000 }: { every?: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const touched = useRef(false);
  useEffect(() => {
    const mark = () => {
      touched.current = true;
    };
    for (const e of INPUT) window.addEventListener(e, mark, { passive: true });
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      passive(!touched.current);
      touched.current = false;
      start(() => router.refresh());
    }, every);
    return () => {
      clearInterval(t);
      for (const e of INPUT) window.removeEventListener(e, mark);
      passive(false);
    };
  }, [router, every]);
  useEffect(() => {
    if (!pending) passive(false);
  }, [pending]);
  return null;
}

export function CheckIn({ ctx, id, branch, label, ready, from }: { ctx: RenderedContext; id: string; branch: string; label: string; ready: boolean; from: string }) {
  const [s, act, pending] = useActionState<VisitState, FormData>(checkInAction, {});
  return (
    <div className="grid min-w-0 content-start gap-1">
      <form action={act} key={`d${s.n ?? 0}`} aria-label={`Pasien datang ${label}`}>
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="id" value={id} />
        <Button type="submit" variant="secondary" disabled={!ready} aria-disabled={pending || !ready}>Pasien Datang</Button>
      </form>
      {!ready && <p className={hintCls}>Bisa dicatat datang mulai {from}.</p>}
      <Notice s={s} />
      {/* every check-in gets the next queue number of the day (DEC-058); it is shown on Antrean */}
      {s.ok && <Link href={`/antrean?cabang=${branch}#menunggu`} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Lihat nomor antrean</Link>}
    </div>
  );
}

// Tutup Kunjungan: a terminal step, so it asks first ("Tutup kunjungan …? …" + Batal). A blocked close shows the reason under it.
export function CloseVisit({ ctx, id, label, blocker }: { ctx: RenderedContext; id: string; label: string; blocker: string | null }) {
  const [s, act, pending] = useActionState<VisitState, FormData>(closeVisitAction, {});
  const [ask, setAsk] = useState(false);
  if (blocker) {
    return (
      <div className="grid min-w-0 content-start gap-0.5">
        <Button type="button" variant="plain" size="sm" className="justify-self-start px-0" disabled aria-disabled aria-describedby={`${id}-cb`}>Tutup Kunjungan</Button>
        <p id={`${id}-cb`} className={hintCls}>{`Belum bisa ditutup: ${blocker.toLowerCase()}.`}</p>
        <Notice s={s} />
      </div>
    );
  }
  return (
    <div className="grid min-w-0 content-start gap-1">
      {!ask ? (
        <Button type="button" variant="plain" size="sm" className="justify-self-start px-0" onClick={() => setAsk(true)}>Tutup Kunjungan</Button>
      ) : (
        <form action={act} key={`t${s.n ?? 0}`} aria-label={`Tutup kunjungan ${label}`} className="grid min-w-0 gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="id" value={id} />
          <p className="m-0 text-sm">Tutup kunjungan ini? Kunjungan yang ditutup tidak bisa dibuka lagi.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" aria-disabled={pending}>Tutup Kunjungan</Button>
            <Button type="button" variant="plain" onClick={() => setAsk(false)}>Batal</Button>
          </div>
        </form>
      )}
      <Notice s={s} />
    </div>
  );
}
