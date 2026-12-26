// What stands on the profile of a patient from FF-6: the next appointment and the wishes on top, Catatan Layanan in the overview and Riwayat Hubungan under Komunikasi.
import "server-only";
import Link from "next/link";
import { WorkRow } from "../../../../components/templates/rows";
import { RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { Db } from "../../../../db/rls/context";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { callbackBranch, nextAppointments } from "../../../../modules/patients/contact/next";
import { patientHistory, patientWishes, SPECIAL_BY, WISH_READERS, WISH_WRITERS } from "../../../../modules/patients/contact/contact";
import { CONTACT_CHANNEL, CONTACT_RESULT, type HistoryRow, REMINDER, wishParts } from "../../../../modules/patients/contact/words";
import { calendar } from "../../../../modules/scheduling/appointments/appointments";
import { dateText, dayTitle, localDate, time, ZONE } from "../../jadwal/labels";
import { SOURCE as LEAD_SOURCE } from "../../lead/labels";
import { ownRead } from "../../pemeriksaan/own-read";
import { REASON } from "../../pasienku/model";
import { VISIT_READERS } from "./tabs";
import { ContactForm, WishForm } from "./hubungan-forms";

const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
const read = async (db: Db, patient: string) => (await patientWishes(db, [patient]))[patient] ?? null;

/** On top of the profile: when she comes next, and what whoever serves her has to know. */
export async function NextUp({ role, patient, books }: { role: string; patient: string; books: boolean }) {
  const d = await ownRead("patient-next", async (db) => ({
    next: VISIT_READERS.includes(role) ? await nextAppointments(db, patient) : null, wish: WISH_READERS.includes(role) ? await read(db, patient) : null,
  }));
  if (!d) return null;
  const [first, ...more] = d.next ?? [];
  const parts = wishParts(d.wish);
  if (!first && !parts.length && !d.wish?.special && !(books && d.next)) return null;
  return (
    <div data-slot="next-up" className="grid min-w-0 gap-1.5 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm [overflow-wrap:anywhere]">
      {first ? (
        <p className="m-0"><span className="font-medium">Janji berikutnya </span>
          <Link href={`/jadwal/${first.id}`} prefetch={false} className="font-medium text-primary underline underline-offset-2">{`${dayTitle(localDate(first.startsAt, first.timezone))}, ${time(first.startsAt, first.timezone)} ${ZONE[first.timezone] ?? ""}`.trim()}</Link>
          {`, ${[first.service, first.performer && `dengan ${first.performer}`, first.branch].filter(Boolean).join(", ")}${more.length ? `. Masih ada ${more.length} janji lain` : ""}.`}</p>
      ) : d.next && books && <p className="m-0 text-muted-foreground">Belum ada janji berikutnya.</p>}
      {(parts.length > 0 || d.wish?.special) && <p className="m-0 flex min-w-0 flex-wrap items-center gap-2">{d.wish?.special && <StatusBadge tone="neutral">Tamu khusus</StatusBadge>}<span className="min-w-0">{parts.join(" · ")}</span></p>}
    </div>
  );
}

export async function WishPart({ ctx, patient, branch, at }: { ctx: RenderedContext; patient: string; branch: string; at: (iso: string) => string }) {
  const writes = WISH_WRITERS.includes(ctx.r);
  const d = await ownRead("patient-wishes", async (db) => {
    const b = writes ? await callbackBranch(db, branch) : null;
    return { wish: await read(db, patient), b, people: b ? (await calendar(db, b.id, b.today, b.today)).performers.map((x) => ({ id: x.id, name: x.name })) : [] };
  });
  if (!d) return <p className={muted}>Catatan layanan belum dapat ditampilkan. Muat ulang halaman.</p>;
  const parts = wishParts(d.wish, { calls: false });
  return (
    <div className="grid min-w-0 justify-items-start gap-3">
      {d.wish?.special && <StatusBadge tone="neutral">Tamu khusus</StatusBadge>}
      {parts.length > 0 ? <ul className="m-0 grid list-disc gap-0.5 pl-5 text-sm">{parts.map((x) => <li key={x} className="[overflow-wrap:anywhere]">{x}</li>)}</ul> : <p className={muted}>Belum ada keinginan khusus.</p>}
      <p className="m-0 text-sm">{`Pengingat janji: ${REMINDER[d.wish?.reminder ?? "whatsapp"]}.${d.wish?.no_calls ? " Jangan ditelepon." : ""}`}</p>
      {d.wish && <p className={muted}>{`Ditulis ${at(d.wish.at)} oleh ${d.wish.by}.`}</p>}
      {d.b && <WishForm ctx={ctx} patient={patient} branch={d.b.id} wish={d.wish} people={d.people} maySpecial={SPECIAL_BY.includes(ctx.r)} />}
    </div>
  );
}

const MESSAGE: Record<string, string> = { care_reminder: "Pengingat janji", aftercare: "Pesan setelah tindakan", bill: "Pesan tagihan", promo: "Pesan promo" };
const CONTACT_OF: Record<string, string> = { desk: "", appointment: "soal janji", care: "setelah tindakan", followup: "tindak lanjut", lead: "sebagai calon pasien" };
export function historyTitle(r: HistoryRow): string {
  if (r.kind === "contact") return [r.channel ? CONTACT_CHANNEL[r.channel] : "Dihubungi", CONTACT_OF[r.what ?? ""]].filter(Boolean).join(" ");
  if (r.kind === "message") return `${MESSAGE[r.what ?? ""] ?? "Pesan"} terkirim`;
  if (r.kind === "task") return `Perlu dihubungi: ${(REASON[r.what as keyof typeof REASON] ?? "tindak lanjut").toLowerCase()}`;
  if (r.kind === "complaint") return r.what === "closed" ? "Keluhan selesai" : "Keluhan dibuka";
  if (r.kind === "survey") return r.what ? `Survei: nilai ${r.what}` : "Survei diisi";
  return `Pertama bertanya lewat ${LEAD_SOURCE[r.what ?? ""] ?? "saluran lain"}`;
}
const TASK: Record<string, string> = { open: "Belum dikerjakan", done: "Selesai", dismissed: "Dilewati" };
export async function HistoryPart({ ctx, patient, branch, at }: { ctx: RenderedContext; patient: string; branch: string; at: (iso: string) => string }) {
  const d = await ownRead("patient-history", async (db) => ({ rows: await patientHistory(db, patient), b: await callbackBranch(db, branch), wish: await read(db, patient) }));
  if (!d) return <p className={muted}>Riwayat hubungan belum bisa dibaca. Muat ulang halaman.</p>;
  const detail = (r: HistoryRow) => [r.kind === "task" ? r.on && `untuk ${dateText(r.on)}` : r.on && `hubungi lagi ${dateText(r.on)}`, r.by && `${r.kind === "task" ? "dipegang" : "oleh"} ${r.by}`, r.branch, r.note].filter(Boolean).join(" · ");
  const badge = (r: HistoryRow) => r.kind === "task" ? <StatusBadge tone={r.result === "open" ? "warning" : "neutral"}>{TASK[r.result ?? ""] ?? "Selesai"}</StatusBadge>
    : r.kind === "contact" ? <StatusBadge tone={r.result === "dijawab" || r.result === "terkirim" ? "success" : "warning"}>{CONTACT_RESULT[r.result ?? ""] ?? "Tercatat"}</StatusBadge> : undefined;
  return (
    <section aria-label="Riwayat hubungan" className="grid min-w-0 gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-semibold">Riwayat hubungan</h3>
        {d.b && <ContactForm ctx={ctx} patient={patient} branch={d.b.id} today={d.b.today} noCalls={d.wish?.no_calls} />}
      </div>
      {d.rows.length === 0 ? <p className={muted}>Belum ada kontak dengan pasien ini.</p> : (
        <RowList label="Riwayat hubungan">
          {d.rows.map((r, i) => <WorkRow key={i} name={historyTitle(r)} badge={badge(r)} detail={[at(r.at), detail(r)].filter(Boolean).join(" · ")} />)}
        </RowList>
      )}
      {d.rows.length >= 100 && <p className={muted}>Yang tampil 100 yang terbaru.</p>}
    </section>
  );
}
