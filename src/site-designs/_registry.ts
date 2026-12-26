// The custom designs of the public clinic site (docs/site-designs.md, CLINIC-SITE.md 6). A design exists only when it is written in this list, so only
// after review, merge and release: nothing is uploaded, and the database holds a key, never code. The default design is not in it.
import type { Design } from "./_contract";
import { contohStudio } from "./contoh-studio";

export type CustomDesign = {
  key: string; // the folder name, [a-z][a-z0-9-]{2,39}; never reused for another design
  label: string; // shown in the console of KlinikMu
  clinic?: string; // the slug of the clinic it was made for: the console offers it to no other. Without it: an example for everybody
  contract: number; // the CONTRACT it was written for; another number draws the default
  theme?: string; // a class of its CSS module that sets --site-* tokens; it lies around every page of the clinic a design may draw, the default's too
  pages: Partial<Design>; // a page that is not here is the default's
};

export const CUSTOM_DESIGNS: readonly CustomDesign[] = [contohStudio];

export const customDesign = (key: string) => CUSTOM_DESIGNS.find((d) => d.key === key);
