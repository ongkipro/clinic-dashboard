// The question at the foot of the receipt (0597): the patient scans it and gives 1 to 5. The code carries only the address.
import { encodeQr, qrPath } from "../../../../modules/vendor/billing/qr";

export function SurveyCode({ url }: { url: string }) {
  const q = qrPath(encodeQr(url));
  return (
    <div className="mt-3 grid justify-items-center gap-1 border-t border-[var(--separator)] pt-3 text-center text-sm break-inside-avoid print:border-dashed print:border-black">
      <p className="m-0 print:font-mono print:text-[8pt] print:leading-[1.3]">Bagaimana kunjungan Anda? Pindai dan beri nilai 1 sampai 5.</p>
      <svg role="img" aria-label="Kode untuk memberi nilai kunjungan" viewBox={`0 0 ${q.size} ${q.size}`} shapeRendering="crispEdges" className="size-32 bg-white print:size-[30mm]">
        <rect width={q.size} height={q.size} fill="#fff" />
        <path d={q.d} fill="#000" />
      </svg>
    </div>
  );
}
