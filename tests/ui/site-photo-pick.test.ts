import { expect, it, vi } from "vitest";
import { selectedPhoto } from "../../src/app/(app)/situs/selected-photo";
import { preparePhoto, type Prepared } from "../../src/app/(app)/pemeriksaan/_media/encode";

vi.mock("../../src/app/(app)/pemeriksaan/_media/encode", () => ({ preparePhoto: vi.fn() }));

it("select B before A finishes: only B can furnish the preview and upload", async () => {
  const a = new File(["a"], "a.png"), b = new File(["b"], "b.png");
  const input = { isConnected: true, files: [a] };
  const first = Promise.withResolvers<Prepared>();
  const second = { thumb: b, full: b, width: 1, height: 1 };
  vi.mocked(preparePhoto).mockReturnValueOnce(first.promise).mockResolvedValueOnce(second);
  const pending = selectedPhoto(input as unknown as HTMLInputElement, a);
  input.files = [b];
  expect(await selectedPhoto(input as unknown as HTMLInputElement, b)).toBe(second);
  first.resolve({ ...second, thumb: a, full: a });
  expect(await pending).toBeNull();
});

it("a removed doctor photo field cannot report a late error; a current bad pick still fails", async () => {
  const file = new File(["bad"], "photo.png");
  const input = { isConnected: true, files: [file] };
  vi.mocked(preparePhoto).mockRejectedValue(new Error("incomplete"));
  const pick = () => selectedPhoto(input as unknown as HTMLInputElement, file);
  await expect(pick()).rejects.toThrow("incomplete");
  const pending = pick();
  input.isConnected = false;
  await expect(pending).resolves.toBeNull();
});
