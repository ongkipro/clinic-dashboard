// The address of the preview: a page of the site with the look in the query, so the frame shows choices that are not saved. Read back by
// /situs/pratinjau; every value goes through normalizeLook there.
import type { SiteLook } from "../../../../modules/public-site/look";

export const PREVIEW = "/situs/pratinjau";
type Choice = Pick<SiteLook, "mood" | "cover" | "order" | "steps" | "accent">;

/** `to` is an address of the public site, "/perawatan?kategori=laser". */
export function previewHref(to: string, v: Choice): string {
  const [path, query = ""] = to.split("?");
  const q = new URLSearchParams(query);
  q.set("suasana", v.mood);
  q.set("sampul", v.cover);
  q.set("urutan", v.order.join(","));
  q.set("cara", v.steps ? "1" : "0");
  q.set("warna", v.accent);
  return `${PREVIEW}${path === "/" ? "" : path}?${q}`;
}
