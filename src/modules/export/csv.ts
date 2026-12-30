// Prefix spreadsheet text even when the importer trims whitespace or control characters.
// The archive size check uses the same predicate before allocating the escaped cell.
export function needsCsvPrefix(text: string): boolean {
  return /^[\u0000-\u001f\u007f]|^[\s\u0000-\u001f\u007f]*[=+\-@]/.test(text);
}
