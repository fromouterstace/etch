export function operatorStorageKey(authUserId: string | null): string {
  return `nqt-operator:${authUserId ?? "anonymous"}`;
}

export function resolveSavedOperatorCode(
  savedCode: string | null,
  users: Array<{ userCode: string }>,
): string {
  return savedCode && users.some((user) => user.userCode === savedCode) ? savedCode : "";
}
