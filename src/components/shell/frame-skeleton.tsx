// What stands on the screen until the shell knows who is reading (app layout): the same frame, panel and header line as the shell, still empty,
// so the page never starts in a narrow box and then jumps. Of the request it knows only the address: plate, way back, and whether tabs will stand there.
import { TitleTabsProvider } from "../templates/title-tabs";
import { Skeleton } from "../ui/skeleton";
import { LoadingList } from "../ui/states";
import { HeadTile } from "./head-tile";
import { TabsPlace } from "./page-tabs";
import s from "./shell.module.css";

const ROWS = [28, 36, 32, 24, 40, 30, 34, 26];

export function FrameSkeleton() {
  return (
    <div className={s.shell} data-slot="frame-skeleton">
      <div className={s.sidebar} aria-hidden="true">
        <div className={s.sideHead}><div className={s.brandRow}><Skeleton className="size-8 shrink-0 bg-tint-soft" /><Skeleton className="h-4 w-32 bg-tint-soft" /></div></div>
        <div className="grid gap-4 px-4 py-6">{ROWS.map((w, i) => <Skeleton key={i} className="h-5 max-w-full bg-tint-soft" style={{ width: `${w * 4}px` }} />)}</div>
      </div>
      <div className={s.main}>
        <div className={s.topbar} aria-hidden="true"><Skeleton className="ml-2 h-6 w-40" /></div>
        <div className={s.content}><TitleTabsProvider bar={<TabsPlace />} mark={<HeadTile />}><main><LoadingList rows={4} label="Memuat" /></main></TitleTabsProvider></div>
      </div>
    </div>
  );
}
