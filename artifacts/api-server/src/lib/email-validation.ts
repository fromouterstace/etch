export function isValidEmailAddress(value: string): boolean {
  if (!value || value.length > 254) return false;
  const separator = value.indexOf("@");
  if (separator <= 0 || separator !== value.lastIndexOf("@")) return false;

  const local = value.slice(0, separator);
  const domain = value.slice(separator + 1);
  if (local.length > 64 || !domain.includes(".")) return false;

  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 32 || code === 127) return false;
  }

  for (const label of domain.split(".")) {
    if (!label || label.length > 63 || label.startsWith("-") || label.endsWith("-")) return false;
    for (const character of label) {
      const code = character.toLowerCase().charCodeAt(0);
      if (!((code >= 97 && code <= 122) || (code >= 48 && code <= 57) || character === "-")) return false;
    }
  }
  return true;
}
