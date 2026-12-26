"use client";
// What a one-time link of the console is about: reads its token from the fragment, asks the sessionless lookup, and says "gone" with one
// neutral answer for anything unusable. `failed`: no answer came, which says nothing about the link.
import { useEffect, useState } from "react";
import { forgetLinkToken, useLinkToken } from "../../../auth/link-token-client";
import { type LinkAnswer, postLink } from "./link-form";

export type LinkView = { kind: "wait" } | { kind: "gone" } | { kind: "failed" } | { kind: "open"; token: string; data: LinkAnswer };

export function useLink(base: string, lookup: string): LinkView {
  const token = useLinkToken(base);
  // Keyed by the token it answers, so a second link pasted into the tab never shows the first one's answer.
  const [answer, setAnswer] = useState<{ token: string; view: LinkView }>();
  useEffect(() => {
    if (!token) return;
    let live = true;
    void postLink(lookup, { token }).then((r) => {
      if (!live) return; // a second link pasted meanwhile
      if (r?.status === 404) forgetLinkToken(base);
      setAnswer({ token, view: r?.data.ok ? { kind: "open", token, data: r.data } : { kind: r?.status === 404 ? "gone" : "failed" } });
    });
    return () => {
      live = false;
    };
  }, [token, base, lookup]);
  if (token === null) return { kind: "gone" };
  return answer && answer.token === token ? answer.view : { kind: "wait" };
}
