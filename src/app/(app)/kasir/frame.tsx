// Shared frame of the Kasir (UX-12): the not-ok states, the page shell, the list card and the patient of a row.
// The branch comes from shell/branch-select.
import { ShoppingBag } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { useId } from "react";
import type { Role } from "../../../auth/policy";
import { ItemCell, PersonCell } from "../../../components/templates/person";
import { ListPage } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { StateTile } from "../../../components/ui/state-tile";
import { PermissionState } from "../../../components/ui/states";
import { AskBranch } from "../pembelian/frame";
import type { NotOk } from "./data";
import { when } from "./labels";

// page: the menu address whose roles the refusal names; roles: the readers of a page that admits more roles than its menu row. missing: what was not found, said on the page itself.
export function NotOkState({ d, title, page = "/kasir", roles, missing = "Tagihan tidak ditemukan di cabang ini.", object = "kasir" }: { d: NotOk; title: string; page?: string; roles?: readonly Role[]; missing?: string; object?: string }) {
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title={title} object={object} page={page} roles={roles} role={d.role} />;
  const back = page === "/kasir/paket-saldo" ? { action: "Buka Paket & Saldo", actionHref: page } : { action: "Buka Kasir", actionHref: "/kasir" };
  if (d.kind === "not-found") return <ListPage as="section" title={title} state={{ kind: "empty", message: missing, ...back }} />;
  if (d.kind === "choose") return <ListPage as="section" title={title} state={{ kind: "rows" }}><AskBranch branches={d.branches} path={page} ask="Cabang mana yang ingin dilihat?" about="Kasir dibaca per cabang." /></ListPage>;
  return <ListPage as="section" title={title} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
}
/** A tenant-wide role reads a bill of any branch, but a request for it is made in that branch (approval_request). */
export const BranchFirst = ({ branch, what }: { branch: string; what: string }) => (
  <p className={muted}>{`Pindah ke cabang tagihan ini dulu (${branch}) untuk ${what}. `}<Link href="/saya/cabang" className={link}>Ganti Cabang</Link></p>
);
/** AU-money-13: a package leaves its bill in Paket & Saldo, by the owner or a manager (package_cancel), never by Batalkan Item or Ajukan Refund. */
export const PackageLine = ({ patient, role }: { patient: string | null | undefined; role: string }) => (
  <>{role === "owner" || role === "manager" ? "Untuk membatalkan paket ini, buka " : "Hanya Manajer atau Owner yang bisa membatalkan paket ini, di "}{patient
    ? <Link href={`/kasir/paket-saldo/${patient}`} prefetch={false} className="font-medium text-primary underline underline-offset-2">Paket &amp; Saldo</Link> : "Paket & Saldo"}.</>
);
export const wide = (role: string) => !["manager", "fo_cashier"].includes(role);
export const Main = ({ children }: { children: React.ReactNode }) => (
  <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</main>
);
export const card = "grid min-w-0 gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[700px]:p-[24px] low:p-[16px]";
export const muted = "m-0 max-w-[70ch] text-xs text-muted-foreground [overflow-wrap:anywhere]";
export const link = "inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center font-medium text-primary no-underline hover:underline [overflow-wrap:anywhere]";
// Label left, value right; the value drops below its label when both do not fit (200 % text).
export const pair = "flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5";

// The card ListPage puts around its one list, for a page with several lists: title, muted line, then a toolbar and the bordered list.
// `tools`: that toolbar, on the title's line where the screen is low.
export function ListCard({ title, note, tools, anchor, children }: { /** where a link on the page leads */ anchor?: string; title: string; note?: string; tools?: React.ReactNode; children: React.ReactNode }) {
  const id = useId();
  return (
    <section id={anchor} aria-labelledby={id} data-slot="list-card" className="scroll-mt-20 grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[1180px]:p-[24px] low:gap-3 low:p-[16px] low:[&_[data-slot=table-box]]:rounded-none low:[&_[data-slot=table-box]]:border-x-0 low:[&_[data-slot=table-box]]:border-b-0">
      <div className="grid min-w-0 gap-4 low:flex low:flex-wrap low:items-center low:justify-between low:gap-x-4 low:gap-y-2">
        <div className="grid min-w-0 gap-1 low:flex low:flex-wrap low:items-baseline low:gap-x-2">
          <h2 id={id} className="m-0 text-base font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">{title}</h2>
          {note && <p className={muted}>{note}</p>}
        </div>
        {tools}
      </div>
      {children}
    </section>
  );
}

/** Around a table of five columns: narrower gaps between the cells on a tablet, so the last column stays in view. */
export const TIGHT = "min-w-0 @min-[28rem]:@max-[42rem]:[&_td]:px-2 @min-[28rem]:@max-[42rem]:[&_th]:px-2";

/** Date and time in a table cell: a line of its own for each where the column is narrow, never a break inside one. */
export const Moment = ({ iso, tz }: { iso: string; tz: string }) => {
  const [date, time] = when(iso, tz).split(", ");
  return <><span className="whitespace-nowrap">{`${date},`}</span> <span className="whitespace-nowrap">{time}</span></>;
};

/** A filter that hides every row, inside the card that holds the filter. */
export const NoMatch = ({ message, clear }: { message: string; clear: string }) => (
  <div role="status" className="grid min-w-0 justify-items-center gap-3 px-4 py-6 text-center">
    <StateTile of="filtered" />
    <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{message}</p>
    <Link href={clear} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Hapus Filter</Link>
  </div>
);

/** Whose bill or payment a row is. A sale without a patient keeps the same place and height. */
export function PatientCell({ p, href }: { p: { name: string | null; mrn: string } | null; href?: string }) {
  // In a table a name breaks between its words, never inside one, and the avatar gives way on a narrow tablet so the last column stays in view.
  if (p) return <span className="grid min-w-0 @min-[28rem]:min-w-22 @min-[28rem]:@max-[40rem]:[&_[data-slot=avatar]]:hidden [&_*]:[overflow-wrap:break-word]"><PersonCell name={p.name ?? "Pasien"} detail={<span className="whitespace-nowrap">{p.mrn}</span>} href={href} /></span>;
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span aria-hidden="true" className="grid @min-[28rem]:@max-[40rem]:hidden size-[min(2rem,44px)] shrink-0 place-items-center rounded-full border border-border bg-muted text-foreground [&_svg]:size-4"><ShoppingBag /></span>
      <span className="grid min-w-0 [&_*]:[overflow-wrap:break-word]"><ItemCell name="Penjualan langsung" code={<span className="whitespace-nowrap">Tanpa pasien</span>} href={href} /></span>
    </span>
  );
}
