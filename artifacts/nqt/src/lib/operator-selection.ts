export function operatorStorageKey(authUserId: string | null): string {
  return `nqt-operator:${authUserId ?? "anonymous"}`;
}

export function resolveSavedOperatorCode(
  savedCode: string | null,
  users: Array<{ userCode: string }>,
): string {
  if (savedCode && users.some((user) => user.userCode === savedCode)) return savedCode;
  return users[0]?.userCode ?? "";
}

const SALES_ROLES = new Set([
  "REP",
  "LEAD",
  "DIR",
  "SALES REP",
  "SALES REPRESENTATIVE",
  "SALES LEADER",
  "SALES DIRECTOR",
]);

export function isSalesProfile(user: { team: string; role: string }): boolean {
  const role = user.role.trim().toUpperCase();
  return SALES_ROLES.has(role) &&
    (user.team.trim().toUpperCase() === "SALES" || role.startsWith("SALES "));
}

export function resolveSavedSalesProfileCode(
  savedCode: string | null,
  users: Array<{ userCode: string; team: string; role: string }>,
): string {
  return savedCode && users.some((user) => user.userCode === savedCode && isSalesProfile(user))
    ? savedCode
    : "";
}
