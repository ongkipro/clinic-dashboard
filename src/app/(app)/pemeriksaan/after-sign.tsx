// Under a signed examination (GAPS N05.2 to N05.4): what still holds each treatment, what was done, and the signed consents of the visit. Each part
// reads for itself (own-read.ts), so the sheet shows also when one of them cannot be read.
import Link from "next/link";
import { Button } from "../../../components/ui/button";
import { StatusBadge } from "../../../components/ui/status-badge";
import { mayOpen } from "../../../lib/may-open";
import { visitConsents } from "../../../modules/clinical/consent/refusal";
import { patientTreatments } from "../../../modules/treatment/record";
import { treatmentOpenPoints } from "../../../modules/treatment/open-points";
import { activeZone } from "../active-zone";
import { ConsentList } from "../persetujuan-tindakan/consent-list";
import { BLOCKER_LABEL } from "../ruang/labels";
import { withChoice } from "../ruang/record-text";
import { RecordView } from "../ruang/record-view";
import { openPoints } from "./open-points";
import { ownRead } from "./own-read";
import { PART, Section } from "./section";

const muted = "m-0 text-sm text-muted-foreground";

/** Whether the treatments can start. The signature alone never says so: the blockers are those of the room and of the start itself. */
export async function BeforeStart({ visit, role, held }: { visit: string; role: string; held: string[] }) {
  const [d, additions] = await Promise.all([
    ownRead("open-points", (db) => treatmentOpenPoints(db, visit)),
    ownRead("additions", async (db) => new Set((await db.query<{ id: string }>(
      `select added_item_id as id from clinical_requests where visit_id = $1 and kind = 'addition' and state = 'approved' and added_item_id is not null`,
      [visit],
    )).rows.map((r) => r.id))),
  ]);
  // Without the additions nobody knows whether an unpaid treatment was left out by the patient or added later: then it is not called ready.
  if (!d || (!additions && d.items.some((i) => withChoice(i.blockers, d.steps).includes("not_chosen")))) return <p className={muted}>Belum dapat ditampilkan apakah tindakan sudah bisa dimulai. Lihat di Ruang Tindakan.</p>;
  if (d.closed || d.items.length === 0) return null;
  const p = openPoints(d, withChoice, held, additions ?? new Set());
  const links = [
    (p.consent || p.refused.length > 0 || p.held.length > 0) && { href: `/persetujuan-tindakan/${visit}?dari=/pemeriksaan/${visit}`, label: "Buka Persetujuan Tindakan" },
    p.choice && { href: `/pendampingan/${visit}`, label: "Buka Pendampingan" },
    p.payment && { href: "/kasir", label: "Buka Kasir" },
    p.ready && { href: `/ruang/${visit}`, label: "Buka Ruang Tindakan" },
  ].filter((x) => !!x).filter((x) => mayOpen(role, x.href));
  return (
    <div className="grid min-w-0 gap-3" role="group" aria-label="Kesiapan tindakan">
      {p.refused.length > 0 && <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Ditolak pasien, jadi tidak dilakukan: ${p.refused.join(", ")}.`}</p>}
      {p.held.length > 0 && <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Ditahan dokter, jadi belum dilakukan: ${p.held.join(", ")}.`}</p>}
      {p.items.length === 0 ? null : p.ready ? <p className="m-0 text-sm">Tindakan dapat dimulai di Ruang Tindakan. Pelaksananya dipilih dan diperiksa saat menekan Mulai.</p> : (
        <>
          <p className="m-0 text-sm font-medium">Tindakan belum dapat dimulai. Yang masih kurang:</p>
          <ul className="m-0 grid min-w-0 list-none gap-2 p-0 text-sm" aria-label="Yang masih kurang sebelum tindakan">
            {p.items.map((i) => (
              <li key={i.id} className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
                <span className="font-medium">{i.name}</span>
                <span className="text-muted-foreground">{i.codes.length === 0 ? "Siap dimulai" : i.codes.map((c) => BLOCKER_LABEL[c] ?? "Syarat lain belum lengkap").join("; ")}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {links.length > 0 && <div className="flex min-w-0 flex-wrap gap-2">{links.map((l) => <Button key={l.href} asChild variant="outline" size="sm"><Link href={l.href} prefetch={false} className="no-underline">{l.label}</Link></Button>)}</div>}
    </div>
  );
}

/** Tindakan yang dilakukan: the record of each finished treatment of this visit (N04's reader), and the consents the patient signed. */
export async function DoneOnVisit({ visit, patient }: { visit: string; patient: string }) {
  const [records, consents] = await Promise.all([
    ownRead("treatment-records", async (db) => (await patientTreatments(db, patient)).filter((r) => r.visit_id === visit)),
    ownRead("visit-consents", (db) => visitConsents(db, visit)),
  ]);
  return (
    <>
      {(records === null || records.length > 0) && (
        <Section id="dilakukan-h" title="Tindakan yang dilakukan">
          {records === null ? <p className={muted}>Belum dapat ditampilkan. Muat ulang halaman.</p> : records.map((r) => (
            <section key={r.execution_id} aria-label={r.name} className={PART}>
              <h3 className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{r.name}</h3>
              <RecordView r={r} />
            </section>
          ))}
        </Section>
      )}
      {(consents === null || consents.length > 0) && (
        <Section id="persetujuan-h" title="Persetujuan dan penolakan" description="Teks dan tanda tangan pasien, seperti saat ditandatangani.">
          {consents === null ? <StatusBadge tone="warning">Belum dapat ditampilkan</StatusBadge> : <ConsentList items={consents} tz={await activeZone()} />}
        </Section>
      )}
    </>
  );
}
