// The clinic of the home page and of /fitur: six rooms under one roof, and every room leads to its area of the product.
import { ChevronRight } from "lucide-react";
import { AREAS } from "./_areas";

export function House() {
  return (
    <div className="km-house @container mx-2.5 min-[700px]:mx-4">
      <div className="km-roof" />
      <div className="km-rooms grid-cols-1 @min-[17em]:grid-cols-2 @min-[46em]:grid-cols-3">
        {AREAS.map((a) => (
          <a key={a.href} href={a.href} className={`km-room ${a.tone} flex min-w-0 flex-col bg-[var(--surface)] text-[var(--label)] no-underline`}>
            <a.Art />
            <span className="block px-3 py-3 @min-[46em]:px-5 @min-[46em]:py-4">
              <span className="flex items-start justify-between gap-x-1 font-semibold leading-snug @min-[46em]:text-[1.125rem]">
                <span className="km-name min-w-0">{a.name}</span>
                <ChevronRight aria-hidden="true" className="mt-[0.15em] size-[1.1em] shrink-0 text-[var(--c)]" />
              </span>
              <span className="mt-1 hidden text-[0.9375rem] leading-snug text-[var(--label-2)] @min-[34em]:block">{a.gain}</span>
            </span>
          </a>
        ))}
      </div>
      <div className="km-pavement" />
    </div>
  );
}
