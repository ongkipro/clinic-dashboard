// A cosmetic notification number (BPOM: NA to NE, then digits). Also with a word before it ("BPOM NA..."). The same pattern as in the database (0398). Plain: the client forms read it too.
export const COSMETIC_NUMBER = /^\s*((B?POM|NO|NOMOR|NOTIFIKASI)[ .:/-]+(RI[ .:/-]+)?)*N[A-E][ .:/-]*\d/i;
export const COSMETIC_INJECTED = "Nomor NA sampai NE adalah nomor kosmetik. Produk ini tidak boleh disuntikkan.";
