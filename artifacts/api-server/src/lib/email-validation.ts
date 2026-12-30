function containsWhitespaceOrControl(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 32 || code === 127) return true;
  }
  return false;
}

function isValidDomainLabel(label: string): boolean {
  if (!label || label.length > 63 || label.startsWith("-") || label.endsWith("-")) return false;
  for (const character of label) {
    const code = character.toLowerCase().charCodeAt(0);
    const isAlphaNumeric = (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
    if (!isAlphaNumeric && character !== "-") return false;
  }
  return true;
}

function isValidDomain(domain: string): boolean {
  if (!domain.includes(".")) return false;
  return domain.split(".").every(isValidDomainLabel);
}

export function isValidEmailAddress(value: string): boolean {
  if (!value || value.length > 254 || containsWhitespaceOrControl(value)) return false;
  const separator = value.indexOf("@");
  if (separator <= 0 || separator !== value.lastIndexOf("@")) return false;
  return value.slice(0, separator).length <= 64 && isValidDomain(value.slice(separator + 1));
}
