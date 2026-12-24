// Pesan › one conversation (UX-17; PR-28; T-090): loads the thread, answers for a missing or refused one; the page itself is ./thread.tsx.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { loadThread } from "../data";
import { DONE } from "../labels";
import { Thread } from "./thread";

export const metadata: Metadata = { title: "Percakapan — Clinic Dashboard" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;
  const d = await loadThread(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <ListPage as="section" title="Percakapan" back={{ label: "Pesan", href: "/pesan" }} state={{ kind: "permission", object: "percakapan WhatsApp", page: "/pesan", role: d.role }} />;
  return <Thread d={d} done={typeof sp.ok === "string" ? DONE[sp.ok] : undefined} />;
}

export default function ConversationPage(props: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Percakapan" back={{ label: "Pesan", href: "/pesan" }} /><LoadingList rows={4} label="Memuat percakapan" /></>}>
        <Body {...props} />
      </Suspense>
    </main>
  );
}
