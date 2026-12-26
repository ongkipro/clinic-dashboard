"use client";
// A clinic that is still being set up (state "provisioning" or "onboarding"; data.ts): the database refuses patient work until KlinikMu opens it, so the shell says
// so once above every page, with the next step of the reader's role, and in place of an error panel ("belum dapat ditampilkan") such a page
// says that it fills once the clinic is open (d-start). A clinic on hold, leaving or closed has one line of its own (HELD); its pages
// work as the database allows (TEN-12).
import { CirclePause, Hourglass } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext } from "react";
import type { Role } from "../../auth/policy";

const NotOpen = createContext<false | "before" | "exit">(false);

// Who can do something about it, and where. Every other role only learns why.
const NEXT: Partial<Record<Role, { text: string; label: string; href: string }>> = {
  owner: { text: "Selesaikan daftar buka klinik, lalu KlinikMu membukanya.", label: "Lihat Daftar", href: "/ringkasan/owner" },
  admin_pusat: { text: "Lengkapi data cabang, lalu KlinikMu membukanya.", label: "Lihat Persiapan", href: "/ringkasan/admin-pusat" },
  facility_head: { text: "Periksa dan setujui dokumen klinis yang diunggah Owner.", label: "Buka Dokumen", href: "/kepatuhan" },
};

const HELD = {
  suspended: { title: "Klinik sedang ditangguhkan.", staff: "Janji yang sudah ada, kasir, dan rekam medis tetap bisa dipakai. Booking, pasien, dan lead baru, pesan promosi, serta perubahan pengaturan berhenti dulu.", owner: "Hubungi KlinikMu untuk mengaktifkannya lagi." },
  exit: { title: "Klinik ini berhenti memakai KlinikMu.", staff: "Rekam medis masih bisa dibaca. Janji, kasir, dan pengaturan tidak bisa dipakai lagi.", owner: "Unduh datanya di Ekspor Data Klinik. Ada yang keliru? Hubungi KlinikMu." },
  closed: { title: "Klinik ini sudah ditutup di KlinikMu.", staff: "Ada yang keliru? Tanyakan kepada Owner.", owner: "Ada yang keliru? Hubungi KlinikMu." },
} as const;

const NOTE = "mb-4 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 rounded-[var(--radius-group)] border border-warning/25 bg-warning-soft/40 px-4 py-2 text-sm print:hidden";

export function NotOpenArea({ notOpen, held, role, children }: { notOpen?: boolean; held?: keyof typeof HELD; role: Role; children: React.ReactNode }) {
  const here = usePathname();
  if (held) {
    const { title, staff, owner } = HELD[held];
    return (
      <>
        <div role="note" data-held={held} className={NOTE}>
          <CirclePause aria-hidden="true" className="size-4 shrink-0 text-warning" />
          <p className="m-0 min-w-0 flex-[1_1_16rem] py-1 [overflow-wrap:anywhere]">
            <span className="font-medium">{title}</span>{" "}
            <span className="text-[var(--label-2)]">{role !== "owner" ? staff : held === "closed" ? owner : `${staff} ${owner}`}</span>
          </p>
        </div>
        <NotOpen.Provider value={held === "exit" && "exit"}>{children}</NotOpen.Provider>
      </>
    );
  }
  if (!notOpen) return children;
  const next = NEXT[role];
  return (
    <NotOpen.Provider value="before">
      <div role="note" data-not-open="" className={NOTE}>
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
const PATIENT_WORK = /^\/(ringkasan\/peran|hari-ini|antrean|pendampingan|pemeriksaan|persetujuan-tindakan|ruang|permintaan|pelimpahan|keluhan|logbook|templat|salinan-rekam-medis|daftar-cadangan|ekspor)(\/|$)/;

// The pages the database shuts for a clinic that is leaving (tenant_capability, state exit). Records, copies, privacy requests and the export stay open:
// a failure there is a real one.
const ENDS = /^\/(ringkasan\/peran|ruang|permintaan\/baru|keluhan|logbook|templat\/surat\/baru|kasir|pesan|stok|situs\/promo)(\/|$)/;

/**
 * An error panel (`children`), or the quiet panel for a page the database shuts in this state of the clinic, where nothing failed and trying again does
 * not help: `before` on patient work until the clinic opens, `ended` on the pages that a leaving clinic no longer uses.
 */
export function WhenOpen({ children, before, ended }: { children: React.ReactNode; before: React.ReactNode; ended: React.ReactNode }) {
  const here = usePathname() ?? "";
  const state = useContext(NotOpen);
  if (state === "before" && PATIENT_WORK.test(here)) return before;
  return state === "exit" && ENDS.test(here) ? ended : children;
}
