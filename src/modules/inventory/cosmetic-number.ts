// A cosmetic notification number (BPOM: NA to NE, then digits). The same pattern as in the database (0253, 0344). Plain: the client forms read it too.
export const COSMETIC_NUMBER = /^\s*N[A-E][ .-]*\d/i;
export const COSMETIC_INJECTED = "Nomor NA sampai NE adalah nomor kosmetik. Produk ini tidak boleh disuntikkan.";
