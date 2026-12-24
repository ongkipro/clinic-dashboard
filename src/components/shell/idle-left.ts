// How long this page has until its idle lock (activity.tsx sets it; without the clinic shell there is no lock). A refresh that starts just
// before the limit is answered after it, with the lock page, and what was typed is gone: worklist-refresh.tsx asks here first.
export const idle: { left: () => number } = { left: () => Infinity };
