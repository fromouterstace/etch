export function slugifySupplier(value: string): string {
  let slug = "";
  let needsSeparator = false;
  for (const character of value.trim().toLowerCase()) {
    const code = character.charCodeAt(0);
    const isAsciiAlphaNumeric =
      (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
    if (!isAsciiAlphaNumeric) {
      needsSeparator = slug.length > 0;
      continue;
    }
    if (needsSeparator) slug += "-";
    slug += character;
    needsSeparator = false;
  }
  return slug;
}
