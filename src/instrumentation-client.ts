// Runs in the browser before the page wakes up (Next file convention), on every host. No telemetry (AGENTS.md): only the pause between resends.
import { pacedActions } from "./lib/resend";

window.fetch = pacedActions(window.fetch.bind(window));
