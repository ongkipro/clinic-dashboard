"use client";
// A clinic that is still being set up (state "provisioning" or "onboarding"; data.ts): the database refuses patient work until KlinikMu opens it, so the shell says
// so once above every page, with the next step of the reader's role, and in place of an error panel ("belum dapat ditampilkan") such a page
// says that it fills once the clinic is open (d-start). Never drawn for a clinic that is live, suspended or closed.
import { Hourglass } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext } from "react";
import type { Role } from "../../auth/policy";

const NotOpen = createContext(false);

// Who can do something about it, and where. Every other role only learns why.
const NEXT: Partial<Record<Role, { text: string; label: string; href: string }>> = {
  owner: { text: "Selesaikan daftar buka klinik, lalu KlinikMu membukanya.", label: "Lihat Daftar", href: "/ringkasan/owner" },
  admin_pusat: { text: "Lengkapi data cabang, lalu KlinikMu membukanya.", label: "Lihat Persiapan", href: "/ringkasan/admin-pusat" },
  facility_head: { text: "Periksa dan setujui dokumen klinis yang diunggah Owner.", label: "Buka Dokumen", href: "/kepatuhan" },
};

export function NotOpenArea({ notOpen, role, children }: { notOpen?: boolean; role: Role; children: React.ReactNode }) {
  const here = usePathname();
  if (!notOpen) return children;
  const next = NEXT[role];
  return (
    <NotOpen.Provider value>
      <div role="note" data-not-open="" className="mb-4 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 rounded-[var(--radius-group)] border border-warning/25 bg-warning-soft/40 px-4 py-2 text-sm print:hidden">
        <Hourglass aria-hidden="true" className="size-4 shrink-0 text-warning" />
        <p className="m-0 min-w-0 flex-[1_1_16rem] py-1 [overflow-wrap:anywhere]">
          <span className="font-medium">Klinik belum dibuka.</span>{" "}
          <span className="text-[var(--label-2)]">{`Pasien belum bisa dilayani. ${next?.text ?? "Owner dan KlinikMu masih menyiapkannya."}`}</span>
        </p>
        {next && next.href !== here && <Link href={next.href} className="inline-flex min-h-[var(--target)] items-center font-medium text-primary no-underline hover:underline">{next.label}</Link>}
      </div>
      {children}
    </NotOpen.Provider>
  );
}

// The pages whose readers the database refuses before the clinic opens (safety_actor, exam_actor, letter_actor, request_actor and the like).
// On every other page a failure is a real one and keeps its own words.
const PATIENT_WORK = /^\/(ringkasan\/peran|hari-ini|antrean|pendampingan|pemeriksaan|persetujuan-tindakan|ruang|permintaan|pelimpahan|keluhan|logbook|templat|salinan-rekam-medis|ekspor)(\/|$)/;

export const FILLED_LATER = "Halaman ini baru terisi setelah klinik dibuka.";
/** An error panel of a page of patient work (`children`), or, before the clinic opens, the quiet panel that says what the page waits for: nothing failed, and trying again does not help. */
export function WhenOpen({ children, before }: { children: React.ReactNode; before: React.ReactNode }) {
  const here = usePathname();
  return useContext(NotOpen) && PATIENT_WORK.test(here ?? "") ? before : children;
}
