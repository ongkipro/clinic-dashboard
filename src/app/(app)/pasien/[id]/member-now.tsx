// The membership that runs, above the tabs of the profile (MF-5): level, percent, last day. Nothing shows for a patient who is no member.
import { StatusBadge } from "../../../../components/ui/status-badge";
import { patientMember } from "../../../../modules/promo/members";
import { day } from "../../kasir/labels";
import { ownRead } from "../../pemeriksaan/own-read";

export const MEMBER_READERS: readonly string[] = ["owner", "admin_pusat", "manager", "finance", "fo_cashier", "auditor", "bc", "central_cs"]; // patient_member

export async function MemberNow({ patient }: { patient: string }) {
  const m = (await ownRead("patient-member", (db) => patientMember(db, patient)))?.periods.find((x) => x.state === "now");
  if (!m) return null;
  return (
    <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <StatusBadge tone="success">{`Member ${m.name}`}</StatusBadge>
      <span className="text-muted-foreground">{`Potongan ${m.percent}% sampai ${day(m.ends_on)}`}</span>
    </p>
  );
}
