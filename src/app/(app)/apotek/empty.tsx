// The empty states of the pharmacy pages with their scene (DESIGN.md Illustration), for a list with nothing in it, never for a refusal.
import { RakKosongScene } from "../../../components/art/scenes";

export const emptyShelf = (message: string) => ({ kind: "empty", message, art: <RakKosongScene /> }) as const;
