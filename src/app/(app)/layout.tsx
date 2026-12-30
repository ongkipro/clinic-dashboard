// Clinic app layout (PR-86, NAV-3): every clinic page renders inside the shell, and the
// shell's server data runs the session gates and context resolution on each request
// (STATUS carried-forward: checkSession + resolveContext on every clinic page).
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { IDLE_LOCK_MS } from "../../auth/policy";
import { TitleTabsProvider } from "../../components/templates/title-tabs";
import { ActivityReport } from "../../components/shell/activity";
import { AttendanceReminder } from "../../components/shell/attendance-reminder";
import { Going } from "../../components/shell/going";
import { ClinicAccent, ClinicLogoProvider } from "../../components/clinic-logo";
import { StaffPhotos } from "../../components/photo";
import { loadShell } from "../../components/shell/data";
import { FrameSkeleton } from "../../components/shell/frame-skeleton";
import { HashTarget } from "../../components/shell/hash-target";
import { HeadTile } from "../../components/shell/head-tile";
import { NotOpenArea } from "../../components/shell/not-open";
import { PlatformNotices } from "../../components/shell/platform-notices";
import { PageTabs } from "../../components/shell/page-tabs";
import { Shell } from "../../components/shell/shell";
import { FieldCheck } from "../../components/ui/field-check";
import { lookIcons } from "../../modules/org/sign-in-look/device";
import { PRODUCT } from "../../lib/product";
import { PAGE_HEADER, signInFor, unlockFor } from "../../lib/return-to";
import { NoRole } from "../(auth)/no-role";
import { ApplyTampilan } from "./saya/tampilan/apply";

export const instant = false;
// A page names itself ("Stok"); the product name is added here. A layout below must not set a title: that would drop this template.
// The icon is the one the clinic chose for its sign-in pages, so the tab does not change after the sign-in (DEC-368).
export async function generateMetadata(): Promise<Metadata> {
  return { title: { template: `%s · ${PRODUCT}`, default: PRODUCT }, robots: { index: false, follow: false }, ...(await lookIcons()) };
}

async function Gated({ children }: { children: React.ReactNode }) {
  const data = await loadShell({ counts: true });
  if (data.kind === "redirect") redirect(data.to === "/masuk" ? signInFor((await headers()).get(PAGE_HEADER)) : data.to === "/terkunci" ? unlockFor((await headers()).get(PAGE_HEADER)) : data.to);
  if (data.kind === "blocked") return <NoRole />;
  return (
    <StaffPhotos files={data.context.staffPhotos}>
    <ClinicAccent accent={data.context.accent} />
    <ClinicLogoProvider src={data.context.logo} icon={data.context.logoIcon}>
    <Shell {...data.context}>
      <ApplyTampilan />
      <ActivityReport staffId={data.context.staffId} name={data.context.name} clinic={data.context.clinic} limitMs={data.context.locksAfterMs ?? IDLE_LOCK_MS} />
      <Going />
      <FieldCheck />
      <HashTarget />
      {/* The frame of every page is the shell's content area (--page-max, shell.module.css); nothing here or on a page sets a width. */}
      <div className="min-w-0">
        <Suspense fallback={null}><PlatformNotices /></Suspense>
        <Suspense fallback={null}><AttendanceReminder /></Suspense>
        <TitleTabsProvider bar={<PageTabs role={data.context.role} counts={data.context.menuCounts} branches={data.context.clinicBranches} />} mark={<HeadTile role={data.context.role} />} role={data.context.role}><NotOpenArea notOpen={data.context.notOpen} held={data.context.held} role={data.context.role}>{children}</NotOpenArea></TitleTabsProvider>
      </div>
    </Shell>
    </ClinicLogoProvider>
    </StaffPhotos>
  );
}

export default async function AppLayout({ children }: LayoutProps<"/">) {
  await connection();
  return (
    // The fallback is static: nothing request-specific renders before the gate passes.
    <Suspense fallback={<FrameSkeleton />}>
      <Gated>{children}</Gated>
    </Suspense>
  );
}
