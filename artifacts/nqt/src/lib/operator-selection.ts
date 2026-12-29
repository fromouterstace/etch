export function salesProfileSlug(fullName: string): string {
  return fullName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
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
