// Mulai di Sini: the first minute after an invitation was accepted. Who you are here, the three pages this role begins with, and the way on.
// Shown once by itself (src/app/page.tsx, first-minute.ts); the address stays open for anyone who wants it back.
import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PersiapanScene } from "../../../../components/art/scenes";
import { landingFor, menuFor, ROLE_LABEL, SAYA, sidebarName } from "../../../../components/shell/nav";
import { PageTitle, RowList } from "../../../../components/templates/templates";
import { WorkRow } from "../../../../components/templates/rows";
import { Button } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { requestContext } from "../../../../modules/org/context/store";
import { FIRST_PAGES } from "./steps";
import { SeenOnce } from "./seen";

export const metadata: Metadata = { title: "Mulai di Sini" };


export default function MulaiPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") redirect("/");
  const { context, clinic, branches, roles } = rc.active;
  const role = context.actingRole;
  const home = landingFor(role);
  if (role === "owner") redirect(home.href);
  const branch = branches.find((b) => b.id === context.activeBranchId)?.name;
  const own = [...menuFor(role).flatMap((g) => g.pages), ...SAYA.filter((p) => p.roles.includes(role))];
  const rows = FIRST_PAGES[role].flatMap(([id, what]) => own.filter((p) => p.id === id).map((p) => ({ ...p, what })));
  return (
    <>
      <SeenOnce />
      <PageTitle title="Mulai di Sini" subtitle={`Anda bekerja sebagai ${new Intl.ListFormat("id-ID").format([role, ...roles.filter((r) => r !== role)].map((r) => ROLE_LABEL[r]))} di ${clinic.name}${branch ? `, ${branch}` : ""}.`} />
      {roles.length > 1 && <p className="m-0 max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Halaman di bawah ini untuk ${ROLE_LABEL[role]}. Untuk bekerja sebagai peran lain, buka menu akun dengan nama Anda, lalu tekan perannya.`}</p>}
      <div className="grid gap-4 min-[1100px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid min-w-0 content-start gap-4">
          <RowList label="Halaman yang Anda pakai setiap hari">
            {rows.map((p) => <WorkRow key={p.id} name={sidebarName(p)} href={p.href} detail={p.what} />)}
            <WorkRow name="Bantuan" href="/saya/bantuan" detail="Cara berpindah halaman dan siapa yang bisa ditanya." />
          </RowList>
          <Button asChild size="lg" className="w-fit max-[700px]:w-full">
            <Link href={home.href}>Buka {home.label}<ArrowRight aria-hidden="true" /></Link>
          </Button>
        </div>
        <div className="grid place-items-center rounded-[var(--radius-group)] border border-border bg-card p-[24px] max-[1099px]:hidden">
          <PersiapanScene className="mx-auto block h-auto w-full max-w-[20rem] @min-[28rem]:h-auto @min-[28rem]:w-full" />
        </div>
      </div>
    </>
  );
}
