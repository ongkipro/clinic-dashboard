"use client";
// The scenes of the console's full-page states, drawn as one client component. Sent as server output, a scene can arrive in pieces, and React
// then hides each piece inside the drawing with a style attribute, which the console's CSP refuses (SEC-21; tests/vendor/scene-csp.test.ts).
export { DeretKlinikScene, MasukScene, PintuKhususScene, TersesatScene } from "../../../components/art/scenes";
