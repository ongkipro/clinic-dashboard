"use client";
// The one way out of the neutral not-found page: the visitor's own previous page. It names no clinic and no address, so the page
// stays the same for an unknown, unpublished and closed clinic. Absent when there is no page to go back to, and without JavaScript.
import { useSyncExternalStore } from "react";
import { Button } from "../../../components/ui/button";

const never = () => () => {};

export function BackButton() {
  const possible = useSyncExternalStore(never, () => window.history.length > 1, () => false);
  if (!possible) return null;
  return (
    <Button type="button" variant="outline" className="justify-self-start" onClick={() => window.history.back()}>
      Kembali ke halaman sebelumnya
    </Button>
  );
}
