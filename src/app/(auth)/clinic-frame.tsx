// The frame of the staff's sign-in pages in the look of the clinic this browser belongs to (DEC-368), else as KlinikMu. The console keeps EntryFrame itself.
import { readableAccent } from "../../styles/tokens";
import { deviceLook } from "../../modules/org/sign-in-look/device";
import { EntryFrame } from "./entry-frame";

export async function ClinicFrame(props: Omit<React.ComponentProps<typeof EntryFrame>, "surface" | "clinic">) {
  const look = await deviceLook();
  return <EntryFrame {...props} clinic={look && { name: look.name, accent: look.accent && readableAccent(look.accent).accent, logo: look.logo && `${look.base}/${look.logo}` }} />;
}
