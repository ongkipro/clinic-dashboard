// Saya hub (PR-84, PR-86, 19 §2.16): landing destination after switching clinic, role or
// branch (switchAction redirects here). Shows who is signed in and the active context, a
// button to the acting role's landing page, the role-filtered Saya links in three groups
// (current role/branch/clinic as trailing values) and Keluar. An Owner grant that waits for an
// answer is marked on Ganti Peran, which is listed then also for a person with one role.
import { cn } from "cn";
import { Bell, Building2, CalendarDays, ChevronRight, CircleHelp, Clock, HandCoins, Headset, Inbox, LayoutDashboard, Palette, ReceiptText, Repeat, Server, ShieldCheck, Store, Target, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { shellFromActive } from "../../../components/shell/context";
import { landingFor } from "../../../components/shell/nav";
import { SignOut } from "../../../components/shell/shell";
import { PersonAvatar, PersonName } from "../../../components/templates/person";
import { PageTitle } from "../../../components/templates/templates";
import { SHEET_PAIRS } from "../../../components/templates/tiers";
import { buttonVariants } from "../../../components/ui/button";
import { Card, CardContent, CardHeader } from "../../../components/ui/card";
import { BlockedState, LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { Tile } from "../../../components/ui/tile";
import { withTenantContext } from "../../../db/rls/context";
import { renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { staffPhotos } from "../../../modules/org/photos/photos";
import { PhotoForm } from "../_foto/photo-form";
import { sayaPages } from "./switches";

export const metadata: Metadata = { title: "Saya" };

async function SayaBody() {
  await connection();
  const data = await requestContext();
  if (data.kind === "redirect") redirect(data.to);
  if (data.kind === "blocked") {
    return (
      <BlockedState
        reason="Akun Anda belum punya peran atau cabang aktif"
        unblock="Owner atau Admin Pusat klinik Anda dapat menambahkannya"
      />
    );
  }
  const c = shellFromActive(data.active);
  const landing = landingFor(c.role);
  const branchName = c.activeBranchId
    ? c.branches.find((b) => b.id === c.activeBranchId)?.name ?? "Cabang"
    : "Semua Cabang";
  const { pages: items, grants } = await sayaPages(data.active);
  const photo = (await withTenantContext(await appPool(), data.active.context, staffPhotos))[c.staffId] ?? null;
  // Each value shows once: on the row that changes it, else in the card.
  const trailing: Record<string, React.ReactNode> = {
    "ganti-peran": grants > 0 ? <StatusBadge tone="warning">Perlu jawaban</StatusBadge> : c.roleLabel,
    "ganti-cabang": branchName,
    "ganti-klinik": c.clinic,
  };
  const inCard = [
    c.clinic,
    !items.some((p) => p.id === "ganti-cabang") && branchName,
    (grants > 0 || !c.canSwitchRole) && `Sebagai ${c.roleLabel}`,
  ].filter(Boolean).join(" · ");
  const sections = SECTIONS.map(([title, ids]) => ({ title, pages: items.filter((p) => ids.includes(p.id)) })).filter((x) => x.pages.length > 0);
  const listed = new Set(SECTIONS.flatMap(([, ids]) => ids));
  const rest = items.filter((p) => !listed.has(p.id));
  if (rest.length > 0) sections.push({ title: "Lainnya", pages: rest });

  return (
    <>
      <Card role="region" aria-label="Akun aktif">
        <CardContent className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-4">
          <PersonAvatar name={c.name} staffId={c.staffId} large />
          <div className="grid min-w-0 flex-[1_1_14rem] gap-0.5">
            <p className="m-0 text-lg font-semibold text-foreground [overflow-wrap:anywhere]"><PersonName name={c.name} role={c.roleLabel} /></p>
            <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]" data-slot="active-context">
              {inCard}
            </p>
          </div>
          <PhotoForm kind="staff" id={c.staffId} name={c.name} file={photo} ctx={renderedContext(data.active.context)} />
          <Link href={landing.href} prefetch={false} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>
            <LayoutDashboard aria-hidden="true" />
            {/* "Ringkasan Owner" would name the role a second time. */}
            Buka {landing.label.replace(/^Ringkasan .+/, "Ringkasan")}
          </Link>
        </CardContent>
      </Card>
      <div className="@container min-w-0">
        <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t4/page:grid-cols-3", SHEET_PAIRS)}>
          {sections.map((sec, i) => (
            <Card key={sec.title} role="region" aria-labelledby={`saya-${i}`} className="gap-0 pb-2">
              <CardHeader className="pb-2"><h2 id={`saya-${i}`} className="m-0 text-base font-semibold text-foreground">{sec.title}</h2></CardHeader>
              <ul className="m-0 grid list-none gap-1 px-2 min-[700px]:px-4">
                {sec.pages.map((p) => (
                  <li key={p.id} className="min-w-0">
                    <Link
                      href={p.href}
                      prefetch={false}
                      className="flex min-h-11 min-w-0 items-center gap-3 rounded-md px-2 py-2 text-sm font-medium text-foreground no-underline transition-colors duration-[var(--dur-press)] hover:bg-accent active:bg-pressed"
                    >
                      <Tile size="sm" icon={ICON[p.id] ?? <UserRound />} subject="main" />
                      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                        <span className="min-w-0">{p.label}</span>
                        {trailing[p.id] && <span className="min-w-0 font-normal text-muted-foreground [overflow-wrap:anywhere]">{trailing[p.id]}</span>}
                      </span>
                      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </div>
      {/* Keluar is also in the menu's Saya group; phone users look for it at the end of this page. */}
      <div className="grid justify-items-start gap-2 [&_svg]:size-4">
        <SignOut staffId={c.staffId} className={cn(buttonVariants({ variant: "outline" }), "text-destructive max-[699px]:w-full")} />
      </div>
    </>
  );
}

const ICON: Record<string, React.ReactElement> = {
  "ganti-peran": <Repeat aria-hidden="true" />, "ganti-cabang": <Store aria-hidden="true" />, "ganti-klinik": <Building2 aria-hidden="true" />,
  keamanan: <ShieldCheck aria-hidden="true" />, notifikasi: <Bell aria-hidden="true" />, tampilan: <Palette aria-hidden="true" />,
  "jadwal-saya": <CalendarDays aria-hidden="true" />, "kehadiran-saya": <Clock aria-hidden="true" />, "permintaan-saya": <Inbox aria-hidden="true" />, "komisi-saya": <HandCoins aria-hidden="true" />, "bayaran-saya": <ReceiptText aria-hidden="true" />,
  "target-saya": <Target aria-hidden="true" />, "tagihan-server": <Server aria-hidden="true" />, "akses-vendor": <Headset aria-hidden="true" />, bantuan: <CircleHelp aria-hidden="true" />,
};

// Saya rows grouped by what they change (ids from SAYA in nav.ts).
const SECTIONS: [string, string[]][] = [
  ["Akun", ["ganti-peran", "ganti-cabang", "ganti-klinik", "keamanan", "notifikasi", "tampilan"]],
  ["Pekerjaan", ["kehadiran-saya", "jadwal-saya", "permintaan-saya", "bayaran-saya", "komisi-saya", "target-saya"]],
  ["Klinik & bantuan", ["tagihan-server", "akses-vendor", "bantuan"]],
];

export default function SayaPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Saya" subtitle="Akun, pekerjaan, dan pengaturan pribadi Anda." />
      <Suspense fallback={<LoadingList rows={5} label="Memuat" />}>
        <SayaBody />
      </Suspense>
    </main>
  );
}
