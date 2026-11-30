// Shared page frame of Stok: the not-ok states and the segment/branch chips (UX-11).
import { redirect } from "next/navigation";
import { ListPage } from "../../../components/templates/templates";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { PermissionState } from "../../../components/ui/states";
import { SEGMENTS } from "./labels";

type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden" } | { kind: "no-branch" } | { kind: "not-found" };
export function NotOkState({ d, title }: { d: NotOk; title: string }) {
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState object="stok" />;
  if (d.kind === "not-found") return <ListPage as="section" title={title} state={{ kind: "empty", message: "Data tidak ditemukan di cabang ini." }} />;
  return <ListPage as="section" title={title} state={{ kind: "empty", message: "Pilih cabang aktif di Saya › Ganti Cabang." }} />;
}

export function BranchChips({ path, branches, active, extra = "" }: { path: string; branches: { id: string; name: string }[]; active: string; extra?: string }) {
  if (branches.length < 2) return null;
  return (
    <LinkTabs
      label="Cabang"
      ariaCurrent="true"
      items={branches.map((b) => ({
        label: b.name,
        href: `${path}?cabang=${b.id}${extra}`,
        active: b.id === active,
      }))}
    />
  );
}

export const segments = (active: string, branch: string, tenantWide: boolean) => SEGMENTS(active, tenantWide ? `?cabang=${branch}` : "");
