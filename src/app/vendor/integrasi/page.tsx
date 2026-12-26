// Integrasi folded into Kesehatan Sistem (AU-growth-vendor-31): the same services, reasons and codes stand there, and the quality of the numbers and the
// sending limit on the record of the clinic. The old address keeps working; the page it leads to judges session and role.
import { redirect } from "next/navigation";
import { tenantParam } from "../_lib/shell";

export default async function IntegrasiPage({ searchParams }: { searchParams: Promise<{ tenant?: string | string[] }> }) {
  const t = tenantParam((await searchParams).tenant);
  redirect(t.kind === "tenant" ? `/vendor/tenant/${t.id}` : "/vendor/kesehatan");
}
