// Pengaturan > Halaman Masuk (0647, DEC-368): the staff's sign-in pages in the clinic's own look. Owner only.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { lookBase } from "../../../../modules/org/sign-in-look/device";
import { signInLook } from "../../../../modules/org/sign-in-look/look";
import { PengaturanFrame, PengaturanRefused } from "../frame";
import { SignInLookPanel } from "./form";

export const metadata: Metadata = { title: "Halaman Masuk · Pengaturan" };

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const role = rc.kind === "blocked" ? undefined : rc.active.context.actingRole;
  if (rc.kind === "blocked" || role !== "owner") return <PengaturanRefused object="halaman masuk" page="/pengaturan/halaman-masuk" roles={["owner"]} role={role} />;
  const look = await withTenantContext(await appPool(), rc.active.context, signInLook);
  return (
    <PengaturanFrame role={role} active="halaman-masuk" body="fill">
      <SignInLookPanel ctx={renderedContext(rc.active.context)} look={look} link={look.enabled && look.key ? `${process.env.APP_URL ?? ""}${lookBase(look.key)}` : null} />
    </PengaturanFrame>
  );
}

export default function Page() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Halaman Masuk" back={{ href: "/pengaturan", label: "Pengaturan" }} subtitle="Logo, ikon, nama, dan warna klinik di halaman masuk staf." />
      <Suspense fallback={<LoadingList rows={4} />}><Body /></Suspense>
    </main>
  );
}
