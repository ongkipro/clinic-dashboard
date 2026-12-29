"use client";
// The parts of the frame that both apps draw: the clinic app (shell.tsx) and the console (app/vendor/_lib/shell.tsx). They know no menu, no role and
// no clinic, and set no style attribute, because the console's CSP refuses one. The look is shell.module.css; every colour follows --tint.
import { ChevronRight, ChevronsUpDown, Search } from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import s from "./shell.module.css";

// The header turns to glass once the page has moved under it.
const onScroll = (notify: () => void) => {
  window.addEventListener("scroll", notify, { passive: true });
  return () => window.removeEventListener("scroll", notify);
};
const useScrolled = () => useSyncExternalStore(onScroll, () => window.scrollY > 10, () => false);

export function BarFrame({ children }: { children: React.ReactNode }) {
  const scrolled = useScrolled();
  return (
    <header data-slot="shell-header" className={scrolled ? `${s.topbar} bar-glass` : s.topbar} data-scrolled={scrolled || undefined}>
      {children}
    </header>
  );
}

/** The head of the sidebar and of the drawer: a mark (initials or an icon), a name and one muted line. */
export function Brand({ mark, name, sub }: { mark: React.ReactNode; name: string; sub: string }) {
  return (
    <div className={s.brandRow}>
      <span className={s.brandMark} aria-hidden="true">
        {mark}
      </span>
      <div className={s.brandText}>
        <span className={s.brand} title={name}>
          {name}
        </span>
        <span className={s.brandSub}>{sub}</span>
      </div>
    </div>
  );
}

// The shortcut hint names the platform's own modifier ("⌘K" on Apple, "Ctrl K" elsewhere).
const noSubscribe = () => () => {};
function useIsApple(): boolean {
  return useSyncExternalStore(noSubscribe, () => /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent), () => false);
}

/** Opens the search: a field-like button in the open sidebar (`side`); beside the rail the same field in the header where it has the room, else an
 *  icon, as on a phone (`bar`; shell.module.css). `what`: what can be found, for the button's name. */
export function SearchButton({ place, what = "halaman atau aksi", onSearch }: { place: "side" | "bar"; what?: string; onSearch: () => void }) {
  const apple = useIsApple();
  return (
    <button
      type="button"
      data-shell-search
      className={place === "side" ? s.sideSearch : `${s.iconButton} ${s.headSearch}`}
      onClick={onSearch}
      aria-keyshortcuts="Control+K Meta+K"
    >
      <Search aria-hidden="true" />
      <span className={s.searchText}>
        Cari<span className="sr-only">{` ${what}`}</span>
        <span aria-hidden="true">...</span>
      </span>
      {/* Decorative hint (the name stays "Cari halaman atau aksi"); it reads "Ctrl K" off Apple (data-ctrl). */}
      <kbd className={s.kbd} aria-hidden="true" data-ctrl={apple ? undefined : ""}>⌘K</kbd>
    </button>
  );
}

/** What stands in the button at the foot of the sidebar: who is signed in. `rest`: a part of the name that is only read aloud. */
export function FootFace({ avatar, name, rest, role }: { avatar: React.ReactNode; name: string; rest?: string; role: string }) {
  return (
    <>
      {avatar}
      <span className={s.footMeta}>
        <span className={s.footName}>{name}</span>
        <span className="sr-only">{rest}</span>
        <span className={s.footRole}>{role}</span>
        <span className="sr-only">, buka menu akun</span>
      </span>
      <ChevronsUpDown aria-hidden="true" className={s.updown} />
    </>
  );
}

/** A labelled part of the menu whose label folds it. The rows stay in the page when it is folded, and the icon rail shows them always
 *  (shell.module.css). `waiting`: what the folded rows count, said on the label; the eye sees a dot. */
export function FoldingSection({ label, open, waiting = 0, onToggle, children }: { label: string; open: boolean; waiting?: number; onToggle: () => void; children: React.ReactNode }) {
  const id = useId();
  return (
    <div className={s.section} data-folded={open ? undefined : ""}>
      <button type="button" className={`${s.sectionLabel} chip-over`} aria-expanded={open} aria-controls={id} onClick={onToggle}>
        {label}
        {!open && waiting > 0 && (
          <span className={s.waits}><span className="sr-only">{`, ${waiting} menunggu`}</span></span>
        )}
        <ChevronRight aria-hidden="true" className={s.chevron} data-open={open} />
      </button>
      <ul id={id} aria-label={label} className={s.loose}>{children}</ul>
    </div>
  );
}
