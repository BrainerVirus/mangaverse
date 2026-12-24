/** The first letter or digit, past an English article and any opening punctuation. */
export function coverInitial(title: string): string {
  const name = title.trim().replace(/^(?:The|A) (?=\S)/, '');
  const letter = /[\p{L}\p{N}]\p{M}*/u.exec(name)?.[0] ?? Array.from(name)[0] ?? '';
  return letter.toUpperCase();
}
