// The day at a glance, above a worklist (APPLE-LAYER.md 3.1): a ring with the finished visits, the same in words, and who comes next. The one
// lit card of its page (.day-card in styles/layer.css). The ring is a picture of the first line, so it is not read aloud.
export function DayCard({ done, all, line, next, also }: { done: number; all: number; line: string; next: string; /** under the line: a link to what is not of today */ also?: React.ReactNode }) {
  return (
    <section aria-label="Kemajuan hari ini" data-slot="day-card" className="day-card flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 @t2/page:pr-5">
      <div className="flex min-w-0 flex-[1_1_16rem] flex-wrap items-center gap-x-4 gap-y-2">
        <span aria-hidden="true" className="day-ring">
          <svg viewBox="0 0 36 36">
            <defs><linearGradient id="day-arc" x1="0" y1="0" x2="1" y2="1"><stop className="from" offset="0" /><stop className="to" offset="1" /></linearGradient></defs>
            <circle cx="18" cy="18" r="15" />
            <circle className="arc" stroke="url(#day-arc)" data-none={done === 0 ? "" : undefined} cx="18" cy="18" r="15" pathLength="100" strokeDashoffset={100 - Math.round((done / Math.max(1, all)) * 100)} />
          </svg>
          <b className="relative text-lg font-semibold tabular-nums">{done}</b>
        </span>
        <p className="m-0 grid min-w-0 flex-[1_1_10rem] text-sm">
          <span className="text-base leading-6 font-semibold tabular-nums">{`${done} dari ${all} kunjungan selesai`}</span>
          <span className="tabular-nums text-[var(--label-2)]">{line}</span>
          {also}
        </p>
      </div>
      <p className="m-0 grid min-w-0 text-sm [overflow-wrap:anywhere] @t2/page:text-right">
        <span className="text-xs text-[var(--label-2)]">Janji berikutnya</span>
        <span className="font-medium tabular-nums">{next}</span>
      </p>
    </section>
  );
}
