// What the question of Tutup Kunjungan names (GAPS N02, CLINICAL-04): the unsigned examination and what was paid and not done. A warning, the
// visit can still close. undefined: nothing read yet; null: it could not be read.
import { KIND_LABEL } from "../permintaan/labels";
import type { ClosingOpen } from "../../../modules/visits/visits";

const item = (x: ClosingOpen["undone"][number]) => `${x.name}${x.quantity > 1 ? ` ${x.quantity} kali` : ""}${x.package ? " (sesi paket)" : ""}`;

export function ClosingNote({ reading, open }: { reading: boolean; open: ClosingOpen | null | undefined }) {
  const lines = reading ? ["Memeriksa yang belum selesai…"]
    : open === null ? ["Tanda tangan dokter dan tindakan yang belum dikerjakan belum bisa diperiksa. Kunjungan tetap bisa ditutup."]
    : !open ? []
    : [
      ...(open.doctor ? [`Pemeriksaan ${open.doctor} belum ditandatangani. Ingatkan dokternya sebelum pasien pulang.`] : []),
      ...(open.undone.length > 0 ? [`Sudah dibayar, belum dikerjakan: ${open.undone.map(item).join(", ")}.${open.undone.some((x) => x.package) ? " Sesi paket kembali ke paketnya bila kunjungan ditutup." : ""}`] : []),
      ...(open.requests.length > 0 ? [`Masih menunggu keputusan dokter: ${open.requests.map((x) => `${KIND_LABEL[x.kind] ?? "Permintaan"} ${x.item} dari ${x.by}`).join(", ")}. Bila kunjungan ditutup, permintaan ini berakhir dan pengusulnya diberi tahu.`] : []),
    ];
  return <div role="status" className="grid min-w-0 gap-2 text-sm empty:hidden">{lines.map((x) => <p key={x} className="m-0 [overflow-wrap:anywhere]">{x}</p>)}</div>;
}
