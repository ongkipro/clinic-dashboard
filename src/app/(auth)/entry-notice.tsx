// The open gangguan or pemeliharaan of KlinikMu above the sign-in form (ACCOUNT-FLOWS.md G8): who cannot get in must not look for the fault at the
// own computer. Kind, title and time only; the text is for signed-in staff. Put it in a <Suspense>: the form never waits for it, and a database
// that does not answer shows nothing here. One read per ten seconds per process, whoever asks.
import { connection } from "next/server";
import { CircleAlert, Wrench } from "lucide-react";
import { appPool } from "../../modules/org/context/store";
import { type EntryNotice as Row, entryNotices } from "../../modules/vendor/notices/notices";
import s from "./entry.module.css";

let memo: { at: number; rows: Promise<Row[]> } | undefined;
function read(): Promise<Row[]> {
  if (!memo || Date.now() - memo.at > 10_000) {
    memo = {
      at: Date.now(),
      rows: appPool().then(entryNotices).catch((e) => {
        console.error("sign-in: platform notices unavailable", { error: e instanceof Error ? e.name : "unknown" });
        return [];
      }),
    };
  }
  return memo.rows;
}

const AT = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const at = (d: Date) => `${AT.format(d)} WIB`;

/** What a person reads: "Pemeliharaan" with its hours, "Gangguan" with the hour it began. Exported for its test. */
export function entryNoticeText(n: Row): { head: string; when: string } {
  if (n.kind === "incident") return { head: `Gangguan: ${n.title}`, when: `Sejak ${at(n.starts_at)}. Sedang ditangani tim KlinikMu.` };
  const until = n.ends_at ? ` sampai ${at(n.ends_at)}` : "";
  return { head: `Pemeliharaan: ${n.title}`, when: n.state === "running" ? `Sedang berjalan${until}.` : `${at(n.starts_at)}${until}.` };
}

export async function EntryNotice() {
  await connection();
  const rows = process.env.APP_DATABASE_URL ? await read() : [];
  if (rows.length === 0) return null;
  return (
    <section aria-label="Kabar dari KlinikMu" className={s.notices}>
      {rows.map((n) => {
        const t = entryNoticeText(n);
        const Icon = n.kind === "incident" ? CircleAlert : Wrench;
        return (
          <div key={n.id} className={s.notice} data-kind={n.kind}>
            <Icon aria-hidden="true" />
            <p>
              <strong>{t.head}</strong>
              {t.when}
            </p>
          </div>
        );
      })}
    </section>
  );
}
