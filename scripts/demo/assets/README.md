# Pictures of the demo clinic

Made up, all of them: generated from text prompts on 25 December 2026 with an image model through a CLI. **Nobody in these pictures exists**; no real person,
patient, doctor or clinic is shown, no picture comes from the web. For demo and staging only, never for advertising a clinic.

| Folder | What | Used by `scripts/demo/fill.ts` for |
|---|---|---|
| `site/` | cover and its small copy, nine treatments, the clinic's mark (`tanda.webp`) | the public site |
| `dokter/` | portraits of the two invented doctors | their public pages |
| `staf/`, `produk/` | portraits of the 21 invented staff members (file: name without title) and the twelve products (file: code), 480 x 480 as the upload form of the app makes them, made on 26 December 2026 | staff and product photos inside the app |
| `klinis/` | face photos of three invented patients, first visit (`-1-`) and today (`-2-`), each with a small copy; `novi-hasil.jpg`: two of them side by side with the eyes covered | private patient records and one Gambar Hasil (`clinical.ts`), never a public page |

Every picture is WebP, except `novi-hasil.jpg`: the app keeps a Gambar Hasil as JPEG only.

Limits, held by `tests/demo/fill.test.ts`: cover 200 KB, every other picture 120 KB, all together under 3 MB, no metadata in any file.
