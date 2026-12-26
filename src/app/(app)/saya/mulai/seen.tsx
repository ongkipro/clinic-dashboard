"use client";
import { useEffect } from "react";
import { firstMinute } from "../../../../lib/first-minute";

/** Mulai di Sini was shown: the next start opens the usual page. */
export function SeenOnce() {
  useEffect(() => firstMinute(false), []);
  return null;
}
