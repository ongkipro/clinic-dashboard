// Konsol Pengelola › Situs Klinik › Sambungan API (0431, CLINIC-SITE.md 9.4): clinics whose own site reads from KlinikMu, their keys, and the addresses entered in our
// Turnstile widget. The feature itself is switched in tab Izin. A key is never shown: only the clinic saw it, once.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusBadge } from "../../../components/ui/status-badge";
import { type ConsoleApiRow, consoleAccess } from "../../../modules/public-api/keys";
import { dayText, KEY_STATE, KIND_LABEL, lastDay, SCOPE_LABEL } from "../../../modules/public-api/labels";
import { NO_NAME } from "../../../modules/vendor/home/labels";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, SiteTabs, whenWib } from "../_lib/shell";
import s from "../_lib/console.module.css";
import { HumanForm, WithdrawForm } from "./actions";

const HREF = "/vendor/sambungan-api";
export const metadata: Metadata = { title: "Sambungan API" };

type Key = ConsoleApiRow["keys"][number];
const used = (k: Key) => (k.lastUsedOn ? dayText(k.lastUsedOn) : "Belum pernah");
const ends = (k: Key) => (k.withdrawnAt ? `Dicabut ${dayText(k.withdrawnAt)}` : `Sampai ${lastDay(k.expiresAt)}`);

function Clinic({ r, mayStop, mayFlag }: { r: ConsoleApiRow; mayStop: boolean; mayFlag: boolean }) {
  const name = r.clinic ?? NO_NAME, id = `klinik-${r.tenantId}`;
  return (
    <section className={s.section} aria-labelledby={id} data-clinic={r.tenantId}>
      <h2 id={id} className={s.sectionTitle}>{name}</h2>
      <dl className={s.facts}>
        <div><dt>Izin</dt><dd><StatusBadge tone={r.on ? "success" : "neutral"}>{r.on ? "Dibuka" : "Ditutup"}</StatusBadge>{r.decision && <p className={s.help}>{r.decision}{r.since && `, ${whenWib(r.since)}`}</p>}</dd></div>
        <div><dt>Situs klinik</dt><dd>{r.published ? "Terbit" : "Belum terbit, API tidak menjawab"}</dd></div>
        <div><dt>Membuat janji</dt><dd>{r.humanHosts.length > 0 ? <>{r.humanHosts.join(", ")}<p className={s.help}>Widget {r.humanSlot}, dicatat {r.humanBy}, {whenWib(r.humanAt!)}</p></> : "Belum disiapkan"}</dd></div>
      </dl>
      <p><Link prefetch={false} className={s.inlineLink} href={`/vendor/tenant/${r.tenantId}`}>Buka detail klinik</Link>{mayFlag && <>{" · "}<Link prefetch={false} className={s.inlineLink} href="/vendor/flag">Ubah izin</Link></>}</p>
      {r.keys.length === 0 ? <p className={s.boxMuted}>Klinik belum membuat kunci.</p> : (
        <>
          <div className={s.tableWrap} role="region" aria-label={`Kunci ${name}`} tabIndex={0}>
            <table className={s.table}>
              <caption className="sr-only">{`Kunci ${name}`}</caption>
              <thead><tr><th scope="col">Kunci</th><th scope="col">Izin dan alamat</th><th scope="col">Status</th><th scope="col">Terakhir dipakai</th><th scope="col">Aksi</th></tr></thead>
              <tbody>
                {r.keys.map((k) => (
                  <tr key={k.id} data-key={k.id}>
                    <th scope="row">{k.name}<p className={s.help}>{KIND_LABEL[k.kind]}, {k.hint}</p></th>
                    <td>{k.scopes.map((x) => SCOPE_LABEL[x]).join(", ")}<p className={s.help}>{k.origins.join(", ")}</p></td>
                    <td><StatusBadge tone={KEY_STATE[k.state].tone}>{KEY_STATE[k.state].label}</StatusBadge><p className={s.help}>{ends(k)}</p></td>
                    <td>{used(k)}</td>
                    <td>{mayStop && k.state === "live" && <WithdrawForm id={k.id} name={k.name} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={s.cards} aria-label={`Kunci ${name}`}>
            {r.keys.map((k) => (
              <li key={k.id} className={s.card}>
                <p className={s.cardTitle}>{k.name}</p>
                <div><StatusBadge tone={KEY_STATE[k.state].tone}>{KEY_STATE[k.state].label}</StatusBadge></div>
                <dl className={s.pairs}>
                  <div><dt>Jenis</dt><dd>{KIND_LABEL[k.kind]}, {k.hint}</dd></div><div><dt>Izin</dt><dd>{k.scopes.map((x) => SCOPE_LABEL[x]).join(", ")}</dd></div>
                  <div><dt>Alamat</dt><dd>{k.origins.join(", ")}</dd></div><div><dt>Berlaku</dt><dd>{ends(k)}</dd></div><div><dt>Terakhir dipakai</dt><dd>{used(k)}</dd></div>
                </dl>
                {mayStop && k.state === "live" && <WithdrawForm id={`${k.id}`} name={k.name} />}
              </li>
            ))}
          </ul>
        </>
      )}
      {(r.on || r.humanHosts.length > 0) && <HumanForm tenant={r.tenantId} hosts={r.humanHosts} slot={r.humanSlot} seen={r.humanAt} />}
    </section>
  );
}

export default async function SambunganApiPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const { user } = gate;
  if (!mayOpen(user.roles, HREF)) return <ConsoleShell user={user} current={HREF}><PermissionState title="Sambungan API" href={HREF} /></ConsoleShell>;
  const r = await consoleAccess(await vendorPool(), gate.caller);
  if (!r.ok) return <RefusedScreen reason={r.reason ?? "forbidden"} />;
  const mayFlag = mayOpen(user.roles, "/vendor/flag"), mayStop = user.roles.some((x) => x === "platform_owner" || x === "support");
  return (
    <ConsoleShell user={user} current={HREF}>
      <div className={s.page}>
        <PageHead href="/vendor/domain" lead="Klinik yang situsnya dibuat pihak lain dan membaca data terbitnya dari KlinikMu." />
        <SiteTabs roles={user.roles} here={HREF} />
        {r.data.rows.length === 0
          ? <ListEmpty title="Belum ada klinik yang memakai sambungan API." action={mayFlag ? <Link prefetch={false} className={s.plain} href="/vendor/flag">Buka Izin</Link> : null}>Pemilik Platform membukanya per klinik di tab Izin. Sesudah itu klinik membuat kuncinya sendiri.</ListEmpty>
          : r.data.rows.map((x) => <Clinic key={x.tenantId} r={x} mayStop={mayStop} mayFlag={mayFlag} />)}
      </div>
    </ConsoleShell>
  );
}
