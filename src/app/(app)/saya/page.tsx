// Saya hub (PR-84, PR-86, 19 §2.16): landing destination after switching clinic, role or
// branch (switchAction redirects here). Shows who is signed in and the active context, a
// text link to the acting role's landing page, the role-filtered Saya links in sections
// (current role/branch/clinic as trailing values) and Keluar.
import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { loadShell } from "../../../components/shell/data";
import { landingFor, sayaFor } from "../../../components/shell/nav";
import { SignOut } from "../../../components/shell/shell";
import { PageTitle } from "../../../components/templates/templates";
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
  // The current value sits on the row that changes it; the card keeps identity.
  const trailing: Record<string, string> = { "ganti-peran": c.roleLabel, "ganti-cabang": branchName, "ganti-klinik": c.clinic };
  const sections = SECTIONS.map(([title, ids]) => ({ title, pages: items.filter((p) => ids.includes(p.id)) })).filter((x) => x.pages.length > 0);
  const listed = new Set(SECTIONS.flatMap(([, ids]) => ids));
  const rest = items.filter((p) => !listed.has(p.id));
  if (rest.length > 0) sections.push({ title: "Lainnya", pages: rest });

  return (
    <div className="grid gap-5">
      <div className="grid gap-1 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
        <p className="m-0 font-semibold text-foreground [overflow-wrap:anywhere]">{c.name}</p>
        <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]" data-slot="active-context">
          {c.clinic}
          {items.some((p) => p.id === "ganti-cabang") ? "" : ` · ${branchName}`} · Sebagai {c.roleLabel}
        </p>
        <Link href={landing.href} prefetch={false} className="inline-flex min-h-[var(--target)] items-center justify-self-start text-sm font-semibold text-[var(--tint)]">
          Buka {landing.label}
        </Link>
      </div>
      {sections.map((sec, i) => (
        <section key={sec.title} aria-labelledby={`saya-${i}`} className="grid min-w-0 gap-2">
          <h2 id={`saya-${i}`} className="m-0 text-sm font-semibold text-muted-foreground">{sec.title}</h2>
          <ul className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
            {sec.pages.map((p) => (
              <li key={p.id}>
                <Link
                  href={p.href}
                  prefetch={false}
                  className="flex min-h-[var(--target)] items-center justify-between gap-3 px-4 py-2.5 text-sm font-medium text-foreground no-underline transition-colors hover:bg-muted/50"
                >
                  <span className="min-w-0">{p.label}</span>
                  <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
                    {trailing[p.id] && <span className="min-w-0 truncate font-normal">{trailing[p.id]}</span>}
                    <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {/* Keluar is also in the menu's Saya group; phone users look for it at the end of this page. */}
      <div className="grid overflow-hidden rounded-[var(--radius-group)] border border-border bg-card shadow-xs">
        <SignOut staffId={c.staffId} className="flex min-h-[var(--target)] w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-4 py-2.5 text-left text-sm font-medium text-[var(--danger)] hover:bg-muted/50 disabled:opacity-50" />
      </div>
    </div>
  );
}

// Saya rows grouped by what they change (ids from SAYA in nav.ts).
const SECTIONS: [string, string[]][] = [
  ["Konteks kerja", ["ganti-peran", "ganti-cabang", "ganti-klinik"]],
  ["Akun", ["keamanan", "notifikasi", "tampilan"]],
  ["Pekerjaan saya", ["jadwal-saya", "komisi-saya", "target-saya"]],
  ["Klinik", ["akses-vendor"]],
  ["Bantuan", ["bantuan"]],
];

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
