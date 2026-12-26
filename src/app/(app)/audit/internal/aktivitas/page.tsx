// The former address of Aktivitas Mencurigakan: these activities are Audit Internal itself now (AU-people-settings-33). The filter goes along.
import { redirect } from "next/navigation";
import { activityHref } from "./model";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  redirect(activityHref({ dari: one("dari"), sampai: one("sampai"), cabang: one("cabang"), jenis: one("jenis"), tampil: one("tampil") }));
}
