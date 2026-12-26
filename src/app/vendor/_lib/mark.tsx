"use client";
// The icon plate of the page's menu area for the shared page heads (PageTitle, DashboardHeader: TitleMark), as the clinic app's layout gives
// it. The console has no tabs of sibling pages, so `bar` stays empty.
import { useMemo } from "react";
import { Bar } from "../../../components/templates/contexts";

export function MarkFrame({ mark, children }: { mark?: React.ReactNode; children: React.ReactNode }) {
  const value = useMemo(() => ({ bar: null, mark, hold: () => () => {} }), [mark]);
  return <Bar.Provider value={value}>{children}</Bar.Provider>;
}
