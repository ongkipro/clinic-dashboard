// Shared frame of the Kasir (UX-12): the not-ok states, branch chips, the page shell.
import { redirect } from "next/navigation";
import { ListPage } from "../../../components/templates/templates";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { PermissionState } from "../../../components/ui/states";
import type { NotOk } from "./data";

export function NotOkState({ d, title }: { d: NotOk; title: string }) {
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState object="kasir" />;
  if (d.kind === "not-found") return <ListPage as="section" title={title} state={{ kind: "empty", message: "Tagihan tidak ditemukan di cabang ini." }} />;
  return <ListPage as="section" title={title} state={{ kind: "empty", message: "Pilih cabang aktif di Saya › Ganti Cabang." }} />;
}
export function BranchChips({ path, branches, active }: { path: string; branches: { id: string; name: string }[]; active: string }) {
  if (branches.length < 2) return null;
  return (
    <LinkTabs
      label="Cabang"
      ariaCurrent="true"
      items={branches.map((b) => ({
        label: b.name,
        href: `${path}?cabang=${b.id}`,
        active: b.id === active,
      }))}
    />
  );
}
export const wide = (role: string) => !["manager", "fo_cashier"].includes(role);
export const Main = ({ children }: { children: React.ReactNode }) => (
  <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</main>
);
export const card = "grid min-w-0 gap-2.5 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
export const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
