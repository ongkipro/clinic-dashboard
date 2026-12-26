// Any unknown /vendor/* path renders the vendor not-found inside the vendor layout (a
// request render with the CSP nonce), not the prerendered global 404.
import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "Halaman tidak ditemukan" };

export default function VendorUnknown() {
  notFound();
}
