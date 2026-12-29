"use client";
// The filled part of a bar, in percent of its track. An SVG, because its width is an attribute there: a style attribute is refused by the console's CSP. A client
// component, so the drawing arrives whole: a streamed piece of an <svg> is hidden by React with such an attribute (tests/vendor/scene-csp.test.ts).
export function Meter({ percent, className }: { percent: number; className?: string }) {
  return <svg aria-hidden="true" className="block size-full"><rect width={`${Math.min(100, Math.max(2, percent))}%`} height="100%" rx="4" className={className} /></svg>;
}
