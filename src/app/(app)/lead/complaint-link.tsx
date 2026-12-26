// The complaint of a low survey score: report it, or, once it is reported, open it. Never a second report from the same score.
import { Flag } from "lucide-react";
import Link from "next/link";
import { Button } from "../../../components/ui/button";

export type LowSurvey = { survey: string; reported?: string };
export const complaintWay = ({ survey, reported }: LowSurvey) => (reported ? { label: "Buka Keluhan", href: `/keluhan/${reported}` } : { label: "Laporkan Keluhan", href: `/keluhan/lapor?survei=${survey}` });
export function ComplaintLink({ name, ...x }: LowSurvey & { name: string }) {
  const { label, href } = complaintWay(x);
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={href} className="no-underline"><Flag aria-hidden="true" />{label}<span className="sr-only">{` ${name}`}</span></Link>
    </Button>
  );
}
