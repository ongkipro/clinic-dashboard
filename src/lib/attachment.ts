// A stored document as a download: always an attachment with its stored type, never rendered inline, never cached.
export const attachment = (f: { fileName: string; mediaType: string; content: Buffer; sha256: string }) =>
  new Response(new Uint8Array(f.content), {
    headers: {
      "content-type": f.mediaType,
      "content-disposition": `attachment; filename="${f.fileName.replace(/[^\w.-]/g, "_")}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
      "x-checksum-sha256": f.sha256,
    },
  });
