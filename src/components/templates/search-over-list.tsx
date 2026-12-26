"use client";
// A search field over a list of people (Pesan, Lead). The words travel in a POST body only (PR-76); while there is an answer it stands in the place of the
// list. The action answers with the rows themselves, drawn on the server. In a ListPage, `list` gives the page its card and count, and `tools` (the filter)
// stands beside the search: they cannot go through `search` and `toolbar` of the page, because one state holds the words and the rows.
import { Search, X } from "lucide-react";
import { useActionState } from "react";
import type { RenderedContext } from "../../modules/org/context/context";
import { ContextFields } from "../context-fields";
import { Button } from "../ui/button";
import { FormNotice } from "../ui/form-notice";
import { FIELD_INPUT } from "../ui/form-styles";

export type ListSearch = { q?: string; error?: string; found?: number; list?: React.ReactNode };
/** `also`: what a search looks in besides the list shown, e.g. "termasuk yang selesai". */
export function SearchOverList({ ctx, action, noun, also, tools, children }: { ctx: RenderedContext; action: (s: ListSearch, f: FormData) => Promise<ListSearch>; noun: string; also: string; tools?: React.ReactNode; list?: { label: string; count?: number }; children: React.ReactNode }) {
  const [s, find, finding] = useActionState<ListSearch, FormData>(action, {});
  const answered = s.found !== undefined;
  return (
    <div data-rows="" className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3">
      <div data-slot="list-toolbar" className="flex min-w-0 flex-wrap items-center gap-2 beside:mx-4 beside:mt-3 print:hidden">
      <form action={find} role="search" aria-label={`Cari ${noun}`} className="flex min-w-0 gap-2 max-[699px]:w-full min-[700px]:max-w-80 min-[700px]:flex-[1_1_11rem]">
        <ContextFields ctx={ctx} />
        <input key={s.q ?? ""} name="q" type="search" defaultValue={s.q ?? ""} maxLength={80} autoComplete="off" aria-label="Nama atau nomor HP" placeholder="Nama atau HP" className={`${FIELD_INPUT} min-w-0 flex-1 text-ellipsis`} />
        <Button type="submit" variant="outline" size="icon" aria-label="Cari" aria-disabled={finding}><Search aria-hidden="true" /></Button>
      </form>
      {tools}
      </div>
      <FormNotice answer={{ error: s.error }} className="beside:mx-4" />
      {answered && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 beside:mx-4">
          <p role="status" className="m-0 text-sm [overflow-wrap:anywhere]">{s.found === 0 ? `Tidak ada ${noun} untuk "${s.q}".` : `${s.found} ${noun} untuk "${s.q}", ${also}.`}</p>
          <form action={find}><Button type="submit" variant="ghost" size="sm"><X aria-hidden="true" />Hapus Pencarian</Button></form>
        </div>
      )}
      {answered ? s.list : children}
    </div>
  );
}
