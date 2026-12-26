// Bertugas Hari Ini is the view "Hari Ini, Semua Petugas" of Jadwal Dokter; this address, which people saved, opens it. No data here.
import { redirect } from "next/navigation";
import { bertugasHref } from "./target";

// Only a redirect: there is no shell to paint, so Next does not check this segment for an instant one.
export const instant = false;

export default async function Page({ searchParams }: { searchParams: Promise<{ cabang?: string | string[] }> }) {
  redirect(bertugasHref((await searchParams).cabang));
}
