// FF-5: how long a patient waits already, for whom, why she stands there, and about how long it still takes. No service and no health word.
import { StatusBadge } from "../../../components/ui/status-badge";
import { CopyText } from "../../../components/ui/copy-text";
import { Notice } from "../../../components/ui/notice";
import { estimateText, lateText, orderText, type Person, tone, type Wait, waited } from "../../../modules/visits/waiting/estimate";

// How long she still waits is said only where it can be told: "belum bisa diperkirakan" on nearly every row told nothing.
const still = (w: Wait) => (w.range ? estimateText(w) : null);
export const WaitBadge = ({ w }: { w?: Wait }) => (w?.waiting ? <StatusBadge tone={tone(w)}>{`Menunggu ${waited(w.minutes)}`}</StatusBadge> : null);
/** The words of the line, for a row that has them in its own line of text. */
export const waitText = (w?: Wait): string[] => (w ? [w.what, orderText(w), still(w)].filter((x): x is string => Boolean(x)) : []);

export function WaitLine({ w, short = false }: { w?: Wait; short?: boolean }) { // short: the row says already what she waits for
  if (!w) return null;
  const rest = [!short && w.what, orderText(w), still(w)].filter(Boolean).join(" · ");
  return (
    <p data-slot="wait-line" className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <WaitBadge w={w} />
      {rest && <span className="min-w-0 [overflow-wrap:anywhere]">{rest}</span>}
    </p>
  );
}

// Who runs late today, with the text for the patients who still come.
export function LateNow({ people, clinic, children }: { people: Person[]; clinic: string; children?: React.ReactNode }) {
  const late = people.filter((p) => p.late > 0);
  if (late.length === 0) return null;
  return (
    <Notice tone="todo" role="region" aria-label="Petugas terlambat">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 font-normal text-foreground">
        {late.map((p) => (
          <div key={p.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <p className="m-0 min-w-0 font-medium [overflow-wrap:anywhere]">{`${p.name} terlambat ${waited(p.late)}`}</p>
            <CopyText text={lateText(clinic, p)} name={`pesan keterlambatan ${p.name}`} label="Salin Pesan" size="sm" />
          </div>
        ))}
        {children}
      </div>
    </Notice>
  );
}
