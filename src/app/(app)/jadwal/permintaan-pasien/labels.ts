// Permintaan Pasien (VF-3): what patients asked from their own page. The desk and the manager at their branch, Central CS every branch (0507 decides again).
import type { PageRequest } from "../../../../modules/crm/patient-page/links";

export const READERS: readonly string[] = ["fo_cashier", "central_cs", "manager"];
export const KIND: Record<PageRequest["kind"], string> = { pindah: "Pindah jadwal", batal: "Batal", tanya: "Pertanyaan", keluhan: "Keluhan", datang: "Diminta dokter datang", produk: "Minta produk" };
export const when = (iso: string, tz: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(new Date(iso));
const day = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
/** The products she asks for again (0654), one after another. */
export const goods = (r: PageRequest) => r.items?.map((i) => `${i.quantity} ${i.name}`).join(", ") ?? null;
/** The wish and the words of the patient, in one line each. */
export const wish = (r: PageRequest) => (r.wish_on ? `${r.kind === "produk" ? "Diambil" : "Ingin"} ${day(r.wish_on)}${r.wish_part ? `, ${r.wish_part}` : ""}` : null);
