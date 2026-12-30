import { preparePhoto } from "../pemeriksaan/_media/encode";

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
