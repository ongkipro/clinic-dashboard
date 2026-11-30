// Saya hub (PR-84, PR-86, 19 §2.16): landing destination after switching clinic, role or
// branch (switchAction redirects here). Shows the active context, a direct link to the
// acting role's landing page, and the role-filtered Saya links.
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { loadShell } from "../../../components/shell/data";
import { landingFor, sayaFor } from "../../../components/shell/nav";
import { PageTitle } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { BlockedState, LoadingList } from "../../../components/ui/states";

export const metadata: Metadata = { title: "Saya — Clinic Dashboard" };

async function SayaBody() {
  await connection();
  const data = await loadShell();
  if (data.kind === "redirect") redirect(data.to);
  if (data.kind === "blocked") {
    return (
      <BlockedState
        reason="Akun Anda belum punya peran atau cabang aktif"
        unblock="Owner atau Admin Pusat klinik Anda dapat menambahkannya"
      />
    );
  }
  const c = data.context;
  const landing = landingFor(c.role);
  const branchName = c.activeBranchId
    ? c.branches.find((b) => b.id === c.activeBranchId)?.name ?? "Cabang"
    : "Semua Cabang";
  const items = sayaFor(c.role, {
    roles: c.canSwitchRole,
    branches: c.branches.length > 1,
    clinics: c.canSwitchClinic,
  });

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
        <p className="m-0 text-sm text-muted-foreground" data-slot="active-context">
          Aktif: <strong className="font-semibold text-foreground">{c.clinic}</strong> · {branchName} · Sebagai {c.roleLabel}
        </p>
        <Link
          href={landing.href}
          prefetch={false}
          className={cn(buttonVariants({ variant: "default" }), "no-underline")}
        >
          Buka {landing.label}
        </Link>
      </div>
      <ul className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
        {items.map((p) => (
          <li key={p.id}>
            <Link
              href={p.href}
              prefetch={false}
              className="flex min-h-[var(--target)] items-center justify-between px-4 py-2.5 text-sm font-medium text-foreground no-underline transition-colors hover:bg-muted/50"
            >
              <span>{p.label}</span>
              <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function SayaPage() {
  return (
    <main className="mx-auto grid w-full max-w-[760px] min-w-0 gap-4">
      <PageTitle title="Saya" />
      <Suspense fallback={<LoadingList rows={5} label="Memuat" />}>
        <SayaBody />
      </Suspense>
    </main>
  );
}
