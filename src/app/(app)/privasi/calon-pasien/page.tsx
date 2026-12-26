// The requests of people who are not patients stand in Permintaan Data; this address opens that list on them (AU-people-settings-32). One request keeps its own page ([id]).
import { redirect } from "next/navigation";
import { CONTACT_LIST } from "./labels";

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  redirect(`${CONTACT_LIST.href}${(await searchParams).status === "selesai" ? "&status=closed" : ""}`);
}
