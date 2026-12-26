// A form of Pembelian that saved leaves its page on the server (pembelian/actions.ts leave): the mocked redirect throws "redirect <address>".
// This reads the answer back from that address: the record it leads to and the message its `?ok=` shows. Any other error stays an error.
import { SAVED } from "../../src/app/(app)/pembelian/labels";

export async function landed<S>(answer: Promise<S>): Promise<S> {
  try {
    return await answer;
  } catch (e) {
    const to = /^redirect (\/pembelian\/.*)$/.exec((e as Error).message)?.[1];
    if (!to) throw e;
    const u = new URL(to, "http://localhost");
    const ok = SAVED[u.searchParams.get("ok") ?? ""];
    if (!ok) throw new Error(`${to} shows no message`, { cause: e });
    return { ok, id: /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec(u.pathname)?.[0] } as S;
  }
}
