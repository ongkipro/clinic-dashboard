// Branch contact details (address and optional WhatsApp/phone number) for patient-facing printable papers.
import { formatPhone } from "../../../lib/phone";
import { ownRead } from "../pemeriksaan/own-read";

export type BranchContact = { address: string | null; phone: string | null };

/** Reads the branch's address and WhatsApp/phone number under RLS; returns null when it cannot be read. */
export async function branchContact(branchId: string): Promise<BranchContact | null> {
  return ownRead("branch-contact", async (db) => {
    const row = (await db.query<BranchContact>(
      `select address, whatsapp_number as phone from branches where id = $1`, [branchId],
    )).rows[0];
    return row ?? null;
  });
}

/** Joins the branch address and formatted phone number with " · ", omitting whichever part is absent. */
export function withPhone(address: string | null | undefined, phone: string | null | undefined): string | null {
  const a = address?.trim() || null;
  const p = phone?.trim() || null;
  const parts = [a, p ? `Telepon atau WhatsApp: ${formatPhone(p)}` : null].filter((x): x is string => Boolean(x));
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** Preview notice when the branch phone could not be read or has not been filled in yet; false when present. */
export function phoneHint(contact: { phone: string | null } | null): string | false {
  if (contact === null) return "Nomor telepon cabang belum dapat dibaca. Muat ulang halaman sebelum mencetak.";
  if (contact.phone?.trim()) return false;
  return "Nomor telepon cabang belum diisi, jadi tidak ada di kertas ini. Isinya di Pengaturan, Data Cabang, bagian Nomor WhatsApp.";
}
