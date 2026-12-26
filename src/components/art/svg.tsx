// The three frames every drawing uses. Decorative only: hidden from assistive technology, no text, no size attribute, no
// inline style (vendor console CSP). Colours are the --art-* tokens and the one-shot motion is keyed by data-art and
// data-move; both live in src/styles/art.css. No hooks, so all art renders on the server.
import type { SVGProps } from "react";
import { cn } from "cn";

export type ArtProps = Pick<SVGProps<SVGSVGElement>, "className" | "strokeWidth">;
type FrameProps = ArtProps & { children: React.ReactNode };

/** Size comes from className or the parent, as with a Lucide icon; 24 px otherwise. */
export function IconSvg({ className, strokeWidth = 1.75, children }: FrameProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-art="icon"
      className={cn("size-6 shrink-0", className)}
    >
      {children}
    </svg>
  );
}

/** 120x90 from 18rem of container width, 160x120 from 28rem, absent below. The box is fixed, so nothing shifts. */
export function SceneSvg({ className, children }: FrameProps) {
  return (
    <svg
      viewBox="0 0 160 120"
      fill="none"
      aria-hidden="true"
      focusable="false"
      data-art="scene"
      className={cn("hidden h-[90px] w-[120px] shrink-0 @min-[18rem]:block @min-[28rem]:h-[120px] @min-[28rem]:w-[160px]", className)}
    >
      {children}
    </svg>
  );
}

/** 48x48 from 30rem of container width, absent below; the greeting text stays. */
export function PortraitSvg({ className, children }: FrameProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      focusable="false"
      data-art="portrait"
      className={cn("hidden size-12 shrink-0 @min-[30rem]:block", className)}
    >
      {children}
    </svg>
  );
}
