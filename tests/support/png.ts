import { pngNaming } from "./whole-png";

/** A 640 by 240 PNG without real pixels, whole to its end: enough for the checks on a signature or photo file. */
export const png = (): Buffer => pngNaming(640, 240);
