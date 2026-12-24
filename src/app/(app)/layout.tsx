// Clinic app layout (PR-86, NAV-3): every clinic page renders inside the shell, and the
// shell's server data runs the session gates and context resolution on each request
// (STATUS carried-forward: checkSession + resolveContext on every clinic page).
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { TitleTabsProvider } from "../../components/templates/title-tabs";
import { LoadingList } from "../../components/ui/states";
import { ActivityReport } from "../../components/shell/activity";
import { Going } from "../../components/shell/going";
import { loadShell } from "../../components/shell/data";
import { HeadTile } from "../../components/shell/head-tile";
import { NotOpenArea } from "../../components/shell/not-open";
import { PageTabs } from "../../components/shell/page-tabs";
import { Shell } from "../../components/shell/shell";
import { NoRole } from "../(auth)/no-role";
import { ApplyTampilan } from "./saya/tampilan/apply";

export const instant = false;
export const metadata: Metadata = { robots: { index: false, follow: false } };

// A page fills the panel, so its right edge stands under the avatar whether the sidebar is open or folded (VOLUM-CONTRACT Page). Many pages
// still name the old 1200 or 1280 px frame, which is lifted here; forms and text keep their own reading width (760, 768 px), at the left.
// lazy: drop the two frame rules when those pages no longer name a frame.
// From 160em the page stops growing (ADAPTIVE.md section 1). The end stands on this box, not on `main`, whose own narrower limit must win.
// A form or settings page ends with its columns (form-page.tsx, settings-frame.tsx), so the actions of its title stand over them;
// a settings page with cards or a table over the whole room (data-fills) does not end before the panel.
const PAGE_WIDTH = "min-w-0 max-w-[160em] [&_[class*='max-w-[1200px]']]:max-w-none [&_[class*='max-w-[1280px]']]:max-w-none [&>main]:ms-0 [&>main]:me-auto " +
  "@t5/page:[&>main:has([data-slot=form-columns]:not([data-fills]))]:max-w-[calc(82em+16px)] @t5/page:[&>main:has([data-slot=settings-frame]:not([data-fills]))]:max-w-[calc(64em+13rem+32px)]";

async function Gated({ children }: { children: React.ReactNode }) {
  const data = await loadShell({ counts: true });
  if (data.kind === "redirect") redirect(data.to);
  if (data.kind === "blocked") return <NoRole />;
  return (
    <Shell {...data.context}>
      <ApplyTampilan />
      <ActivityReport />
      <Going />
      <div className={PAGE_WIDTH}>
        <TitleTabsProvider bar={<PageTabs role={data.context.role} counts={data.context.menuCounts} />} mark={<HeadTile role={data.context.role} />}><NotOpenArea notOpen={data.context.notOpen} role={data.context.role}>{children}</NotOpenArea></TitleTabsProvider>
      </div>
    </Shell>
  );
}

export default async function AppLayout({ children }: LayoutProps<"/">) {
  await connection();
  return (
    // The fallback is static: nothing request-specific renders before the gate passes.
    <Suspense
      fallback={
        <div style={{ padding: 16, maxWidth: 560, margin: "0 auto" }}>
          <LoadingList rows={4} label="Memuat" />
        </div>
      }
    >
      <Gated>{children}</Gated>
    </Suspense>
  );
}
