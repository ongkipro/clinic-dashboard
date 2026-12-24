// The file a release of a held batch asks for (0247, STOCK-14): a PNG by its first bytes, synthetic.
export const EVIDENCE = { name: "catatan-suhu.png", content: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("catatan suhu sintetis")]) };
