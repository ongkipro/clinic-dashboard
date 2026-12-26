// Under Diskusi Pilihan (N01): the package sessions reserved for this visit, the packages of the plan, Minta Dokter Ubah Rencana and Pasien Tidak Membeli.
// Shown once the doctor is done. A closed visit keeps only the record that the patient bought nothing.
import Link from "next/link";
import { Announcement, Announcer } from "../../../components/ui/announcer";
import type { VisitIntake } from "../../../modules/clinical/intake/intake";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { VisitChoices } from "../../../modules/pharmacy/choices";
import { ZONE } from "../hari-ini/labels";
import { Section } from "../pemeriksaan/section";
import { NoPurchaseRecord, OtherWays, PackageChoices } from "./choices";
import type { OfferedPackage } from "./data";

export function DiscussionEnd({ ctx, visit, choices, offered, tz, planned = null }: {
  ctx: RenderedContext; visit: Pick<VisitIntake["visit"], "id" | "closed" | "doctor" | "selection">; choices: VisitChoices | null; offered: OfferedPackage[]; tz: string;
  planned?: string[] | null; // the services of the active plans; null: not read, or the choice is already made
}) {
  if (visit.doctor !== "done") return null;
  if (!choices) return <p className="m-0 text-sm text-muted-foreground">Paket dan sesi pasien belum dapat ditampilkan. Muat ulang halaman.</p>;
  const record = choices.no_purchase;
  if (visit.closed && !record) return null;
  const marked = new Map(choices.packages.map((x) => [x.plan_item_id, x]));
  // A chosen package stays listed when the doctor has since taken it out of the plan, so it can be taken back.
  const rows = [...offered.map((o) => ({ ...o, state: marked.get(o.id) })), ...choices.packages.filter((x) => !offered.some((o) => o.id === x.plan_item_id)).map((x) => ({ id: x.plan_item_id, name: x.name, plan: "Rencana sebelumnya", price: null, services: [], bought: false, state: x }))]
    .map((r) => ({ ...r, state: r.state ? (r.state.sold ? "sold" as const : "chosen" as const) : "open" as const }));
  const at = `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: tz }).format(new Date(record?.recorded_at ?? 0))} ${ZONE[tz] ?? ""}`.trim();
  return (
    <Section id="keputusan-h" title="Keputusan Pasien">
      <Announcer>
        <div className="grid min-w-0 gap-4">
          <Announcement />
          {choices.sessions.length > 0 && (
            <div className="grid min-w-0 gap-1">
              <h3 className="m-0 text-sm font-semibold">Sesi paket dipesan untuk kunjungan ini</h3>
              <ul aria-label="Sesi paket dipesan" className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm">
                {choices.sessions.map((s) => <li key={s.service_item_id} className="[overflow-wrap:anywhere]">{`${s.name ?? "Layanan"} · ${s.count} sesi, sudah dibayar lewat paket`}</li>)}
              </ul>
              {/* The treatment room starts only what the doctor planned: a session alone does not reach it. */}
              {!visit.closed && planned && choices.sessions.some((s) => !planned.includes(s.service_item_id)) && (
                <p className="m-0 text-sm [overflow-wrap:anywhere]">
                  {`${choices.sessions.filter((s) => !planned.includes(s.service_item_id)).map((s) => s.name ?? "Layanan").join(", ")} belum ada di rencana dokter, jadi Ruang Tindakan belum bisa memulainya. `}
                  <Link href={`/permintaan/baru?visit=${visit.id}`} className="font-medium text-primary underline underline-offset-2">Minta dokter menambahkannya</Link>
                </p>
              )}
            </div>
          )}
          {!visit.closed && rows.length > 0 && <PackageChoices ctx={ctx} visit={visit.id} rows={rows} locked={record ? "Pasien tercatat tidak membeli. Batalkan catatan itu dulu." : null} />}
          {record
            ? <NoPurchaseRecord ctx={ctx} visit={visit.id} record={record} at={at} open={!visit.closed} />
            : !visit.closed && <OtherWays ctx={ctx} visit={visit.id} noPurchase={visit.selection !== "done" && visit.selection !== "not_needed" && choices.packages.length === 0} />}
        </div>
      </Announcer>
    </Section>
  );
}
