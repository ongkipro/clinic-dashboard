// The pause between two sendings of the same action. `experimental.useOffline` sends an action again the moment a one-byte check of the server
// succeeds. When the server is there but this one request is cut off every time (a proxy that refuses the upload, a filter on the network) that
// was more than a hundred sendings a second, without end (measured 24 Dec 2026). The first repeat still goes out at once; the next ones wait
// 1, 2, 4 ... 30 seconds. Installed before the page wakes up (src/instrumentation-client.ts); shown by components/shell/connection.tsx.
const LONGEST = 30_000;

let lost = 0; // sendings in a row that got no answer
const told = new Set<() => void>();
const count = (n: number) => {
  const was = stuck();
  lost = n;
  if (stuck() !== was) told.forEach((tell) => tell());
};

/** The server answers, but the action does not come through. */
export const stuck = () => lost > 1;
export const onStuck = (tell: () => void) => {
  told.add(tell);
  return () => void told.delete(tell);
};

export const pause = (n: number) => (n < 2 ? 0 : Math.min(LONGEST, 1000 * 2 ** (n - 2)));

export function pacedActions(real: typeof fetch): typeof fetch {
  return async (input, init) => {
    if (init?.method !== "POST" || !new Headers(init.headers).has("next-action")) return real(input, init);
    try {
      const answer = await real(input, init);
      count(0);
      return answer;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      count(lost + 1);
      await new Promise((again) => setTimeout(again, pause(lost)));
      throw e;
    }
  };
}
