"use server";
// Names or corrects what a photo shows (media_area_set, 0271): doctor, nurse or facility head of the branch, on a photo they may open.
import { type PhotoArea, setMediaArea } from "../../../../modules/clinical/media/media";
import { PHOTO_AREAS } from "../../../../modules/clinical/schema";
import type { PaperState } from "../../pelimpahan/run";
import { runPaper, str, UUID } from "../../pelimpahan/run";
import type { MediaState } from "./actions";
import { HOST_PATH } from "./labels";

export async function areaAction(p: MediaState, f: FormData): Promise<MediaState> {
  const [media, area, path] = [str(f, "media"), str(f, "area"), str(f, "path")];
  const no = (error: string): MediaState => ({ error, n: p.n ?? 0, values: { area } });
  if (!UUID.test(media) || !HOST_PATH.test(path)) return no("Muat ulang halaman, lalu coba lagi.");
  if (!PHOTO_AREAS.includes(area as PhotoArea)) return no("Pilih yang terlihat di foto.");
  const r: PaperState = await runPaper(p, f, "Tanda foto disimpan.", { path }, (db, key) => setMediaArea(db, key, media, area as PhotoArea));
  return r.error ? { ...r, values: { area } } : r;
}
