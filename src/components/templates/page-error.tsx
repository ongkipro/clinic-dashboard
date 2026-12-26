"use client";
// What an `error.tsx` draws. Next shows it once for every slot that failed, so under a ListRecord it can stand in the list, in the record's place or in
// both: there the frame is the page's `main`, and the place without an open record says no title of its own.
import { TersesatScene } from "../art/scenes";
import { ErrorState } from "../ui/states";
import { useFramePlace } from "./list-record";
import { ListPage, PageTitle } from "./templates";

export function PageError({ title, message, onRetry, error }: { title: string; message: string; onRetry: () => void; error?: unknown }) {
  const place = useFramePlace();
  const As = place ? "section" : "main";
  return (
    <As data-slot="page-error" className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {place !== "choose" && <PageTitle title={title} />}
      <ErrorState message={message} onRetry={onRetry} error={error} />
    </As>
  );
}

/** What a page inside the shell shows for a record or an address that is not there: on the frame, in the record's place when it stands beside its list. */
export function PageNotFound() {
  const place = useFramePlace();
  return (
    <ListPage as={place ? "section" : "main"} title="Halaman tidak ditemukan" state={{ kind: "empty",
      message: "Alamat ini tidak ada atau sudah dipindahkan. Periksa tautannya, atau kembali ke halaman utama Anda.", action: "Kembali ke Halaman Utama", actionHref: "/", art: <TersesatScene /> }} />
  );
}
