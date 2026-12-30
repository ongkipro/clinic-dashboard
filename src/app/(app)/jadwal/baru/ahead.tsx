"use client";
// Janji Baru and Lead Buat Janji: what this patient already has (upcoming appointments and open paid package sessions), and a warning when
// the chosen day already holds an appointment for her. Advisory only: never blocks booking.
import Link from "next/link";
import { startTransition, useActionState, useEffect } from "react";
import { FIELD_HINT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { Notice } from "../../../../components/ui/notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { dateLabel, STATE } from "../labels";
import { aheadAction, type AheadState } from "./ahead-action";

const LIMIT = 5;

export function useAhead({ ctx, branch, tz, patient, answers }: { ctx: RenderedContext; branch: string; tz: string; patient: string; answers: number }): AheadState {
  const [s, act] = useActionState<AheadState, FormData>(aheadAction, {});
  const asked = patient && branch ? `${patient}|${branch}` : "";
  const { t, r, b } = ctx;
  useEffect(() => {
    if (!asked) return;
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: t, ctx_r: r, ctx_b: b, patient, branch, tz })) f.set(k, v);
    startTransition(() => act(f));
  }, [act, t, r, b, patient, branch, tz, asked, answers]);
  return asked && s.asked === asked ? s : {};
}

export function Ahead({ state }: { state: AheadState }) {
  if (!state.asked) return null;
  if (state.failed) {
    return (
      <div data-slot="patient-ahead" className="grid min-w-0 gap-1">
        <p className={FIELD_LABEL}>Yang sudah dimiliki pasien ini</p>
        <p role="status" className="m-0 text-sm text-muted-foreground">Janji dan sisa paket pasien ini belum dapat ditampilkan. Janji tetap bisa dibuat.</p>
      </div>
    );
  }
  const visits = state.visits ?? [];
  const packages = state.packages ?? [];
  const unpaid = packages.slice(LIMIT).filter((p) => p.owing).length;
  if (visits.length === 0 && packages.length === 0) {
    return (
      <div data-slot="patient-ahead" className="grid min-w-0 gap-1">
        <p className={FIELD_LABEL}>Yang sudah dimiliki pasien ini</p>
        <p className={FIELD_HINT}>Belum ada janji mendatang atau sisa sesi paket.</p>
      </div>
    );
  }
  return (
    <div data-slot="patient-ahead" className="grid min-w-0 gap-1">
      <p className={FIELD_LABEL}>Yang sudah dimiliki pasien ini</p>
      <ul className="m-0 grid min-w-0 list-none gap-1.5 p-0 text-sm">
        {visits.slice(0, LIMIT).map((v, i) => {
          const whenText = `${v.date || dateLabel(v.day)}, ${v.when}`;
          if (!v.id) {
            return <li key={`hidden-${i}-${v.day}-${v.when}`} className="min-w-0 [overflow-wrap:anywhere]">{`${whenText} · di cabang lain`}</li>;
          }
          const tail = [v.service, v.branch, v.performer].filter(Boolean).join(" · ");
          const st = v.state ? (STATE[v.state] ?? { label: v.state, tone: "neutral" as const }) : null;
          return (
            <li key={v.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 [overflow-wrap:anywhere]">
              <span>
                <Link href={`/jadwal/${v.id}`} target="_blank" rel="noopener" prefetch={false} className="font-medium text-primary underline-offset-2 hover:underline">
                  {whenText}<span className="sr-only"> (tab baru)</span>
                </Link>
                {tail && ` · ${tail}`}
              </span>
              {st && <StatusBadge tone={st.tone}>{st.label}</StatusBadge>}
            </li>
          );
        })}
        {visits.length > LIMIT && <li className="text-muted-foreground">{`dan ${visits.length - LIMIT} janji lagi`}</li>}
        {packages.slice(0, LIMIT).map((p) => <li key={p.key} className="min-w-0 [overflow-wrap:anywhere]">{p.text}</li>)}
        {packages.length > LIMIT && <li className="text-muted-foreground">{`dan ${packages.length - LIMIT} layanan paket lagi${unpaid > 0 ? `, ${unpaid} belum lunas` : ""}`}</li>}
      </ul>
    </div>
  );
}

export function SameDay({ state, date }: { state: AheadState; date: string }) {
  const hits = date ? (state.visits ?? []).filter((v) => v.day === date) : [];
  if (hits.length === 0) return null;
  const lines = hits.map((v) =>
    v.branch
      ? `Pasien ini sudah punya janji${v.service ? ` ${v.service}` : ""} jam ${v.when} di ${v.branch} pada tanggal ini.`
      : `Pasien ini sudah punya janji jam ${v.when} di cabang lain pada tanggal ini.`,
  );
  return (
    <Notice tone="note" role="status" data-slot="same-day">
      {`${lines.join(" ")} Periksa dulu. Janji lain pada hari itu tetap bisa dibuat, asal jamnya tidak sama.`}
    </Notice>
  );
}
