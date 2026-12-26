// Halaman Pasien on the profile (VF-3): whether the patient has a working link, who made it and whether it was opened; make one, end it.
// The aftercare messages carry a link of their own to the same page, so they are counted here and end together.
import { StatusBadge } from "../../../../components/ui/status-badge";
import { pageStatus } from "../../../../modules/crm/patient-page/links";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { requestContext } from "../../../../modules/org/context/store";
import { ownRead } from "../../pemeriksaan/own-read";
import { EndLink, MakeLink } from "./page-link-forms";

const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground";
const ENDED = { staff: "Tautan terakhir diakhiri staf.", new_link: "Tautan terakhir sudah diganti.", number_changed: "Tautan terakhir berakhir karena nomor HP pasien berubah." };

export async function PageLinkPart({ ctx, patient, tz }: { ctx: RenderedContext; patient: string; tz: string }) {
  const [d, rc] = [await ownRead("patient-page", (db) => pageStatus(db, patient)), await requestContext()];
  if (!d) return <p className={muted}>Belum bisa dimuat. Muat ulang halaman.</p>;
  const at = (x: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: tz }).format(new Date(x));
  const l = d.link;
  return (
    <div className="grid min-w-0 gap-3">
      {l ? (
        <div className="grid min-w-0 justify-items-start gap-1 text-sm">
          <StatusBadge tone={l.opened_at ? "success" : "neutral"}>{l.opened_at ? "Sudah dibuka pasien" : "Belum dibuka"}</StatusBadge>
          <span className="text-muted-foreground">{`${l.origin === "booking" ? "Dibuat saat booking online" : `Dibuat ${l.by ?? "staf"}`}, ${at(l.at)}. Berlaku sampai ${at(l.expires_at)}.`}</span>
        </div>
      ) : <p className={muted}>{`Jadwal, sisa sesi, rutinitas, dan struk untuk pasien, dibuka dengan tautan dan kode. ${d.aftercare > 0 ? "" : d.ended?.reason ? ENDED[d.ended.reason] : "Belum ada tautan."}`}</p>}
      {d.aftercare > 0 && <p className={muted}>{`${d.aftercare} tautan dari pesan setelah tindakan masih bisa dibuka.`}</p>}
      {!d.phone && <p className={muted}>Pasien belum punya nomor HP, jadi hanya bisa masuk dengan kode dari klinik.</p>}
      <MakeLink ctx={ctx} patient={patient} clinic={rc.kind === "ok" ? rc.active.clinic.name : "klinik"} tz={tz} again={l !== null} />
      {(l || d.aftercare > 0) && <EndLink ctx={ctx} patient={patient} />}
    </div>
  );
}
