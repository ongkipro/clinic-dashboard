// The complaint of a low survey score: report it, or, once it is reported, open it. Never a second report from the same score.
import { Flag } from "lucide-react";
import Link from "next/link";
import { Button } from "../../../components/ui/button";

export type LowSurvey = { survey: string; reported?: string };
export function ComplaintLink({ survey, reported, name }: LowSurvey & { name: string }) {
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={reported ? `/keluhan/${reported}` : `/keluhan/lapor?survei=${survey}`} className="no-underline"><Flag aria-hidden="true" />{reported ? "Buka Keluhan" : "Laporkan Keluhan"}<span className="sr-only">{` ${name}`}</span></Link>
    </Button>
  );
}
