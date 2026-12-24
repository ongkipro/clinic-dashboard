"use client";
// What an `error.tsx` draws. Next shows it once for every slot that failed, so under a ListRecord it can stand in the list, in the record's place or in
// both: there the frame is the page's `main`, and the place without an open record says no title of its own.
import { ErrorState } from "../ui/states";
import { useFramePlace } from "./list-record";
import { PageTitle } from "./templates";

export function PageError({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  const place = useFramePlace();
  const As = place ? "section" : "main";
  return (
    <As data-slot="page-error" className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {place !== "choose" && <PageTitle title={title} />}
      <ErrorState message={message} onRetry={onRetry} />
    </As>
  );
}
