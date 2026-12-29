// Konsol Pengelola › Situs Klinik › Sambungan API (0431, CLINIC-SITE.md 9.4): clinics whose own site reads from KlinikMu, their keys, and the addresses entered in our
// Turnstile widget. The feature itself is switched in tab Izin. A key is never shown: only the clinic saw it, once.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { DataColumn } from "../../../components/templates/data-table";
import { Facts } from "../../../components/templates/facts";
import { FormSection } from "../../../components/templates/form-page";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { TablePart } from "../../../components/templates/table-part";
import { buttonVariants } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { StatusBadge } from "../../../components/ui/status-badge";
import { type ConsoleApiRow, consoleAccess } from "../../../modules/public-api/keys";
import { dayText, KEY_STATE, KIND_LABEL, lastDay, SCOPE_LABEL } from "../../../modules/public-api/labels";
import { NO_NAME } from "../../../modules/vendor/home/labels";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, SiteTabs, whenWib } from "../_lib/shell";
import { HumanForm, WithdrawForm } from "./actions";

const HREF = "/vendor/sambungan-api";
export const metadata: Metadata = { title: "Sambungan API" };

const TEXT = "m-0 text-sm text-foreground [overflow-wrap:anywhere]";
type Key = ConsoleApiRow["keys"][number];
const used = (k: Key) => (k.lastUsedOn ? dayText(k.lastUsedOn) : "Belum pernah");
const ends = (k: Key) => (k.withdrawnAt ? `Dicabut ${dayText(k.withdrawnAt)}` : `Sampai ${lastDay(k.expiresAt)}`);

const kind = (k: Key) => `${KIND_LABEL[k.kind]}, ${k.hint}`;
const scopes = (k: Key) => k.scopes.map((x) => SCOPE_LABEL[x]).join(", ");
const state = (k: Key) => <StatusBadge tone={KEY_STATE[k.state].tone}>{KEY_STATE[k.state].label}</StatusBadge>;
const LINK = `${buttonVariants({ variant: "outline", size: "sm" })} no-underline`;

function Clinic({ r, mayStop, mayFlag }: { r: ConsoleApiRow; mayStop: boolean; mayFlag: boolean }) {
  const name = r.clinic ?? NO_NAME;
  const act = (k: Key) => mayStop && k.state === "live" && <WithdrawForm id={k.id} name={k.name} />;
  const columns: [DataColumn<Key>, ...DataColumn<Key>[]] = [
    { id: "kunci", label: "Kunci", cell: (k) => <ItemCell name={k.name} code={kind(k)} /> },
    { id: "izin", label: "Izin dan alamat", fill: true, cell: (k) => <>{scopes(k)}<p className={FIELD_HINT}>{k.origins.join(", ")}</p></> },
    { id: "status", label: "Status", cell: (k) => <>{state(k)}<p className={FIELD_HINT}>{ends(k)}</p></> },
    { id: "dipakai", label: "Terakhir dipakai", cell: used },
    { id: "aksi", label: "Aksi", cell: act },
  ];
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" data-clinic={r.tenantId}>
      <FormSection id={`klinik-${r.tenantId}`} title={name} stacked
        action={<div className="flex min-w-0 flex-wrap items-center gap-2"><Link prefetch={false} className={LINK} href={`/vendor/tenant/${r.tenantId}`}>Buka Detail Klinik</Link>{mayFlag && <Link prefetch={false} className={LINK} href="/vendor/flag">Buka Izin</Link>}</div>}>
        <Facts rows={[
          ["Izin", <><StatusBadge tone={r.on ? "success" : "neutral"}>{r.on ? "Dibuka" : "Ditutup"}</StatusBadge>{r.decision && <span className={`${FIELD_HINT} block`}>{r.decision}{r.since && `, ${whenWib(r.since)}`}</span>}</>],
          ["Situs klinik", r.published ? "Terbit" : "Belum terbit, API tidak menjawab"],
          ["Membuat janji", r.humanHosts.length > 0 ? <>{r.humanHosts.join(", ")}<span className={`${FIELD_HINT} block`}>Widget {r.humanSlot}, dicatat {r.humanBy}, {whenWib(r.humanAt!)}</span></> : "Belum disiapkan"],
          r.keys.length === 0 && ["Kunci", "Klinik belum membuat kunci."],
        ]} />
        {(r.on || r.humanHosts.length > 0) && (
          <Disclosure summary={r.humanHosts.length > 0 ? "Ubah atau tutup pembuatan janji" : "Siapkan pembuatan janji"}>
            <HumanForm tenant={r.tenantId} hosts={r.humanHosts} slot={r.humanSlot} seen={r.humanAt} />
          </Disclosure>
        )}
      </FormSection>
      {r.keys.length > 0 && (
        <TablePart title={`Kunci ${name}`}>
          <TableOrRows label={`Kunci ${name}`} columns={columns} rows={r.keys} rowKey={(k) => k.id} mark={(k) => ({ "data-key": k.id })} row={(k) => (
            <WorkRow key={k.id} mark={{ "data-key": k.id }} name={k.name} badge={state(k)} detail={kind(k)} next={act(k)}>
              <div className="grid min-w-0 gap-1">
                <p className={TEXT}>{scopes(k)}</p>
                <p className={FIELD_HINT}>Alamat: {k.origins.join(", ")}</p>
                <p className={FIELD_HINT}>{ends(k)} · Terakhir dipakai: {used(k)}</p>
              </div>
            </WorkRow>
          )} />
        </TablePart>
      )}
    </div>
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
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead href="/vendor/domain" lead="Klinik yang situsnya dibuat pihak lain dan membaca data terbitnya dari KlinikMu." />
        <SiteTabs roles={user.roles} here={HREF} />
        {r.data.rows.length === 0
          ? <ListEmpty title="Belum ada klinik yang memakai sambungan API." action={mayFlag ? <Link prefetch={false} className={LINK} href="/vendor/flag">Buka Izin</Link> : null}>Pemilik Platform membukanya per klinik di tab Izin. Sesudah itu klinik membuat kuncinya sendiri.</ListEmpty>
          : r.data.rows.map((x) => <Clinic key={x.tenantId} r={x} mayStop={mayStop} mayFlag={mayFlag} />)}
      </div>
    </ConsoleShell>
  );
}
