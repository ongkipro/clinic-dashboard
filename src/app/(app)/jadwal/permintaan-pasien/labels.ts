// Permintaan Pasien (VF-3): what patients asked from their own page. The desk and the manager at their branch, Central CS every branch (0507 decides again).
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { PageRequest, RequestBill } from "../../../../modules/crm/patient-page/links";

export const READERS: readonly string[] = ["fo_cashier", "central_cs", "manager"];
export const KIND: Record<PageRequest["kind"], string> = { pindah: "Pindah jadwal", batal: "Batal", tanya: "Pertanyaan", keluhan: "Keluhan", datang: "Diminta dokter datang", produk: "Minta produk" };
export const when = (iso: string, tz: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(new Date(iso));
const day = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
/** The products she asks for again (0654), one after another. */
export const goods = (r: PageRequest) => r.items?.map((i) => `${i.quantity} ${i.name}`).join(", ") ?? null;
/** The wish and the words of the patient, in one line each. */
export const wish = (r: PageRequest) => (r.wish_on ? `${r.kind === "produk" ? "Diambil" : "Ingin"} ${day(r.wish_on)}${r.wish_part ? `, ${r.wish_part}` : ""}` : null);
/** The bill made for a request for products (0656), in the words of the cashier. */
export const BILL: Record<RequestBill["state"], { label: string; tone: StatusTone }> = {
  unpaid: { label: "Belum dibayar", tone: "warning" }, part: { label: "Dibayar sebagian", tone: "warning" }, paid: { label: "Lunas", tone: "success" }, closed: { label: "Sisa tidak ditagih lagi", tone: "neutral" },
  cancel_asked: { label: "Pembatalan diajukan", tone: "warning" }, cancelled: { label: "Tagihan dibatalkan", tone: "locked" }, emptied: { label: "Semua item dibatalkan", tone: "neutral" }, refunded: { label: "Uang dikembalikan", tone: "neutral" },
};
/** What a row shows: every bill in force, else the newest one that ended. */
export const shownBills = (all: RequestBill[], request: string) => { const own = all.filter((b) => b.request_id === request), live = own.filter((b) => b.live); return live.length ? live : own.slice(0, 1); };
