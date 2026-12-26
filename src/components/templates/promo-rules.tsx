// "Yang boleh dan tidak boleh dalam promosi" (q-privacy-15), the same list wherever a clinic writes site text, campaigns or replies. Closed by default:
// it is a help beside the work, not the work.
import { PROMO_DO, PROMO_DONT } from "../../modules/public-site/rules/promotion";
import { Disclosure } from "../ui/disclosure";

export function PromoRules({ open, message, className }: { open?: boolean; message?: boolean; className?: string }) {
  const list = (title: string, items: readonly string[]) => (
    <section className="grid min-w-0 content-start gap-1">
      <h3 className="m-0 text-sm font-semibold">{title}</h3>
      <ul className="m-0 grid list-disc gap-1 pl-5 text-sm [overflow-wrap:anywhere]">{items.map((x) => <li key={x}>{x}</li>)}</ul>
    </section>
  );
  return (
    <Disclosure summary="Yang boleh dan tidak boleh dalam promosi" open={open} className={className}>
      <div className="@container grid min-w-0 gap-3 pt-1">
        <div className="grid min-w-0 gap-4 @min-[36rem]:grid-cols-2">{list("Boleh", PROMO_DO)}{list("Jangan", PROMO_DONT)}</div>
        <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {message ? "Di pesan promo, aplikasi hanya mengingatkan. Klinik yang memutuskan dan bertanggung jawab atas isinya. " : "Di situs, kata yang dilarang ditolak saat diterbitkan. "}
          Sumber: Permenkes 1787/2010, PP 28/2024 Pasal 424, dan UU Perlindungan Konsumen.
        </p>
      </div>
    </Disclosure>
  );
}
