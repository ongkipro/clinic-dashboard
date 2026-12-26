// The words of a page that waits for the opening of the clinic (not-open.tsx). A file of its own: server files draw them too, and a value taken
// from a "use client" file reaches the server as a reference, not as text (tests/ui/client-boundary.test.ts).
export const FILLED_LATER = "Halaman ini baru terisi setelah klinik dibuka.";
/** The same for a clinic that is leaving: the page does not come back, so nobody is told to try again. */
export const NOT_USED = "Halaman ini tidak bisa dipakai lagi karena klinik berhenti memakai KlinikMu.";
