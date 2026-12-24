// Jarak dan tindak lanjut of one service (rulebook 116, 0258): the numbers in force, who confirmed them, on what source, and the ones before. Read apart from
// the service itself, so the page still shows when it cannot be read.
import "server-only";
import Link from "next/link";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type IntervalRule, intervalRule, plannedRules } from "../../../modules/treatment/intervals";
import { Button } from "../../../components/ui/button";
import { day } from "../ruang/record-text";

export async function loadRule(item: string) {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  return withTenantContext(await appPool(), rc.active.context, (db) => intervalRule(db, item)).catch((e) => {
    if (!(e instanceof CommandError)) console.error("layanan: reader failed", { reader: "interval", error: e instanceof Error ? e.name : "unknown" });
    return null;
  });
}
const at = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
const words = (r: IntervalRule) => [
  r.min_days ? `jarak minimal ${r.min_days} hari` : null, ...r.moments.map((m) => `${m.by} hari ke-${m.day}`),
].filter(Boolean).join(", ") || "dikosongkan";
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export async function IntervalSection({ item, role }: { item: string; role: string }) {
  const d = await loadRule(item);
  if (!d) return <p className="m-0">Jarak perawatan belum dapat ditampilkan. Muat ulang halaman.</p>;
  const now = d.now && (d.now.min_days || d.now.moments.length) ? d.now : null;
  const next = plannedRules(d.rows, d.today);
  const before = d.rows.filter((r) => r.id !== d.now?.id && !next.includes(r));
  return (
    <div className="grid min-w-0 justify-items-start gap-3 text-sm [overflow-wrap:anywhere]">
      {now ? (
        <div className="grid min-w-0 gap-0.5">
          <p className="m-0 font-medium">{`${cap(words(now))}.`}</p>
          <p className="m-0 text-muted-foreground">{`Dikonfirmasi ${now.confirmed_by}, ${at.format(new Date(now.confirmed_at))}. Berlaku mulai ${day(now.effective_from)}. Sumber: ${now.source}.`}</p>
        </div>
      ) : <p className="m-0">Belum ada angka yang dikonfirmasi, jadi tidak ada peringatan jarak dan tidak ada telepon tindak lanjut.</p>}
      {next.map((r) => <p key={r.id} className="m-0">{`Mulai ${day(r.effective_from)}: ${words(r)}. Dikonfirmasi ${r.confirmed_by}.`}</p>)}
      {before.length > 0 && (
        <details className="min-w-0">
          <summary className="flex min-h-[var(--target)] cursor-pointer items-center font-medium">Angka sebelumnya</summary>
          <ul className="m-0 grid list-none gap-2 p-0">{before.map((r) => <li key={r.id}>{`${day(r.effective_from)}: ${words(r)}. Dikonfirmasi ${r.confirmed_by}.${r.source ? ` Sumber: ${r.source}.` : ""}`}</li>)}</ul>
        </details>
      )}
      {role === "facility_head"
        ? <div className="flex min-w-0 flex-wrap gap-2"><Button asChild variant="outline"><Link href={`/layanan/${item}/jarak`} className="no-underline">{now ? "Ubah Angka" : "Isi Angka"}</Link></Button><Button asChild variant="outline"><Link href="/layanan/angka-awal" className="no-underline">Angka Awal Klinis</Link></Button></div>
        : <p className="m-0 text-muted-foreground">Angka ini diisi oleh dokter penanggung jawab klinik.</p>}
    </div>
  );
}
