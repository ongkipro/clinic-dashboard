// Loading state of every console page (10 State Copy Patterns: skeleton only, no text; UI-5). It mirrors the console frame
// (sidebar from 700 px, top bar, title and three blocks) so the layout does not jump when the page streams in. Static, no animation.
import s from "./_lib/console.module.css";

export default function VendorLoading() {
  return (
    <div className={s.shell} role="status" aria-busy="true" aria-label="Memuat halaman">
      <div className={s.sidebar} aria-hidden="true" />
      <div className={s.mainArea}>
        <div className={s.topbar} aria-hidden="true" />
        <div className={s.content}>
          <div className={s.page} aria-hidden="true">
            <div className="flex min-w-0 items-start gap-4 min-[700px]:min-h-[3.375rem] low:min-h-[2.25rem]">
              <div className={`${s.skeleton} mt-px size-[44px] shrink-0 max-[699px]:hidden low:-my-1`} />
              <div className="grid min-w-0 flex-1 pt-0.5"><div className={`${s.skeleton} my-1 h-6 w-48`} /><div className={`${s.skeleton} my-0.5 h-4 w-80 max-w-full low:hidden`} /></div>
            </div>
            {[0, 1, 2].map((i) => (
              <div key={i} className={`${s.skeleton} min-h-16`} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
