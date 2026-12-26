// The example of a custom design (docs/site-designs.md): an editorial magazine for a made-up clinic. Doctors and the list of branches are left to the
// default on purpose: they show how a default page looks inside a design's theme.
import type { CustomDesign } from "../_registry";
import { Branch } from "./branch";
import styles from "./design.module.css";
import { Home } from "./home";
import { Treatment } from "./treatment";
import { Treatments } from "./treatments";

export const contohStudio: CustomDesign = {
  key: "contoh-studio",
  label: "Contoh Studio",
  contract: 1,
  theme: styles.studio,
  pages: { home: Home, treatments: Treatments, treatment: Treatment, branch: Branch },
};
