/** Two letters of a name. What stands in brackets, a title with a dot and marks are no part of it ("Budi Platform (contoh)" is BP). */
export function initialsOf(name: string): string {
  const parts = name.replace(/\(.*?\)/g, " ").split(/\s+/).filter((w) => /^\p{L}/u.test(w) && !w.endsWith("."));
  if (parts.length === 0) return "KM";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
