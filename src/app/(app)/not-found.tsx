// notFound() from a staff page (G-22 / H-16, UI-5): inside the shell and on the frame of every page. An address no page answers to keeps the
// root's own (src/app/not-found.tsx), which needs neither session nor shell.
import type { Metadata } from "next";
import { PRODUCT } from "../../lib/product";
import { PageNotFound } from "../../components/templates/page-error";

export const metadata: Metadata = { title: { absolute: `Halaman tidak ditemukan · ${PRODUCT}` } };

export default function NotFound() {
  return <PageNotFound />;
}
