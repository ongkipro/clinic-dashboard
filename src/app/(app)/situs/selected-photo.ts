import { extension, preparePhoto } from "../pemeriksaan/_media/encode";

// Decoding can finish after another pick, or after the doctor turned the photo off.
// Neither a result nor an error from that earlier file belongs to the current selection.
export async function selectedPhoto(input: HTMLInputElement, file: File, side?: number) {
  const current = () => input.isConnected && input.files?.[0] === file;
  try {
    const photo = await preparePhoto(file, side);
    return current() ? photo : null;
  } catch (error) {
    if (current()) throw error;
    return null;
  }
}

/** Puts the prepared photo into the form. A file that was picked but is not ready, or cannot be read, never counts as "keep the stored one": the server asks for a photo then. */
export function attachPhoto(f: FormData, photo: Blob | null) {
  const pick = f.get("pick");
  f.delete("pick");
  if (photo) f.set("photo", photo, `dokter.${extension(photo)}`);
  else if (pick instanceof File && (pick.name !== "" || pick.size > 0)) f.delete("keepPhoto"); // nothing picked = no name and no bytes; an empty file has a name
}
