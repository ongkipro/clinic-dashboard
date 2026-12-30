// KlinikMu's public support phone and email on Saya › Bantuan : the same public read as the sign-in help page, no tenant data.
import { connection } from "next/server";
import { formatPhone } from "../../../../lib/phone";
import { siteIdentity } from "../../../klinikmu/_shell";

const LINK = "inline-flex min-h-[var(--target)] items-center text-primary no-underline hover:underline";

export async function KlinikMuContact() {
  await connection();
  const { phone, email } = await siteIdentity();
  if (!phone && !email) {
    return <p className="m-0">Nomor dan email KlinikMu belum tersedia di aplikasi. Nomornya ada di kontrak klinik Anda.</p>;
  }
  return (
    <p className="m-0">
      {phone && <a href={`tel:${phone.replace(/[^+\d]/g, "")}`} className={LINK}>{formatPhone(phone)}</a>}
      {phone && email && " · "}
      {email && <a href={`mailto:${email}`} className={LINK}>{email}</a>}
    </p>
  );
}
