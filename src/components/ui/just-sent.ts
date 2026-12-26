// Whether this person sent a form a moment ago. The answer of a save can be lost while the save itself stands, so only then does an error state add
// that it may be stored (states.tsx); a page that was only opened says that it could not be loaded. A filter writes
// method="get" (tests/ui/form-method.test.ts), a search of people is a post with role="search"; every other form is a post that may store something. By time, not by page: a save often ends on another address.
const WHILE_MS = 120_000;
let at = -Infinity;
const mark = (e: Event) => { if (e.target instanceof HTMLFormElement && e.target.getAttribute("method")?.toLowerCase() !== "get" && e.target.getAttribute("role") !== "search") at = performance.now(); };

export const justSent = () => performance.now() - at < WHILE_MS;
// Heard from the first load of this file, which the root error page brings to every page.
if (typeof document !== "undefined") document.addEventListener("submit", mark, true);
