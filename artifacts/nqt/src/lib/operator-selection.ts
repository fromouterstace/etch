export function operatorStorageKey(authUserId: string | null): string {
  return `nqt-operator:${authUserId ?? "anonymous"}`;
}

export function salesProfileSlug(fullName: string): string {
  return fullName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function resolveSavedOperatorCode(
  savedCode: string | null,
  users: Array<{ userCode: string; isActive?: boolean }>,
): string {
  if (savedCode && users.some((user) => user.userCode === savedCode && user.isActive !== false)) return savedCode;
  return users.find((user) => user.isActive !== false)?.userCode ?? "";
}

const SALES_ROLES = new Set([
  "SLS",
  "SLM",
  "REP",
  "LEAD",
  "DIR",
  "SALES REP",
  "SALES REPRESENTATIVE",
  "SALES MANAGER",
  "SALES LEADER",
  "SALES DIRECTOR",
]);

export function isSalesProfile(user: { team: string; role: string; isActive?: boolean }): boolean {
  if (user.isActive === false) return false;
  const role = user.role.trim().toUpperCase();
  return SALES_ROLES.has(role) &&
    (user.team.trim().toUpperCase() === "SALES" || role.startsWith("SALES "));
}

export function resolveSavedSalesProfileCode(
  savedCode: string | null,
  users: Array<{ userCode: string; team: string; role: string; isActive?: boolean }>,
): string {
  return savedCode && users.some((user) => user.userCode === savedCode && isSalesProfile(user))
    ? savedCode
    : "";
}
