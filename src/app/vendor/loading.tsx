// Loading state of every Konsol Vendor page (10 State Copy Patterns: skeleton only, no text; UI-5). It mirrors the console frame
// (sidebar from 700 px, top bar, title and three blocks) so the layout does not jump when the page streams in. Static, no animation.
import s from "./_lib/console.module.css";

export default function VendorLoading() {
  return (
    <div className={s.shell} role="status" aria-busy="true" aria-label="Memuat Konsol Vendor">
      <div className={s.sidebar} aria-hidden="true" />
      <div className={s.mainArea}>
        <div className={s.topbar} aria-hidden="true" />
        <div className={s.content}>
          <div className={s.page} aria-hidden="true">
            <div className={`${s.skeleton} h-8 w-48`} />
            {[0, 1, 2].map((i) => (
              <div key={i} className={`${s.skeleton} min-h-16`} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
