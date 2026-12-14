export interface NewSignupContext {
  environment: string;
  host: string;
  nowIso: string;
  replitAccount?: string;
  ipv4?: string;
  ipv6?: string;
}

export interface DiscordNewEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordNewEmbedPayload {
  username: string;
  embeds: Array<{
    title: string;
    description: string;
    color: number;
    fields: DiscordNewEmbedField[];
    footer: { text: string };
    timestamp: string;
  }>;
}

export interface UserSignupRow {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  createdAt: string;
}

export interface OrgSignupRow {
  id: number;
  name: string;
  slug: string;
  planTier: string;
  status: string;
  ownerEmailDomain: string | null;
  createdAt: string;
}

export interface SignupRunningCounts {
  sessionNewUsers: number;
  sessionNewOrgs: number;
  totalUsers: number;
  totalOrgs: number;
  todayUsers: number;
  todayOrgs: number;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`;
}

export function inferAuthProvider(userId: string): string {
  if (userId.startsWith("google:")) return "Google";
  if (userId.startsWith("microsoft:")) return "Microsoft";
  return "Standard";
}

export function diffNewUsers(
  prevIds: Set<string>,
  currUsers: UserSignupRow[],
): UserSignupRow[] {
  return currUsers.filter((u) => !prevIds.has(u.id));
}

export function diffNewOrganizations(
  prevIds: Set<number>,
  currOrgs: OrgSignupRow[],
): OrgSignupRow[] {
  return currOrgs.filter((o) => !prevIds.has(o.id));
}

function formatUserLine(u: UserSignupRow): string {
  const fullName = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
  const label = fullName ? `${fullName} (${u.email ?? u.id})` : (u.email ?? u.id);
  return `- **${truncate(label, 120)}** — ${inferAuthProvider(u.id)} | id: \`${u.id}\``;
}

function formatOrgLine(o: OrgSignupRow): string {
  const domain = o.ownerEmailDomain ? ` | domain: ${o.ownerEmailDomain}` : "";
  return `- **${truncate(o.name, 100)}** (\`${o.slug}\`, #${o.id}) — tier: **${o.planTier}** | status: ${o.status}${domain}`;
}

function formatSection<T>(
  label: string,
  items: T[],
  formatter: (item: T) => string,
): string | null {
  if (items.length === 0) return null;
  const plural = items.length === 1 ? "" : "s";
  const lines = items.slice(0, 10).map(formatter);
  const extra = items.length > 10 ? `\n…and ${items.length - 10} more` : "";
  return `**New ${label}${plural} (${items.length})**\n${lines.join("\n")}${extra}`;
}

function buildSignupsTitle(userCount: number, orgCount: number): string {
  const parts: string[] = [];
  if (orgCount > 0) parts.push(`+${orgCount} Org${orgCount === 1 ? "" : "s"}`);
  if (userCount > 0) parts.push(`+${userCount} User${userCount === 1 ? "" : "s"}`);
  return parts.length > 0 ? `[NEW] ${parts.join(" & ")}` : "[NEW] Growth Update";
}

export function buildNewSignupsAlertPayload(
  newUsers: UserSignupRow[],
  newOrgs: OrgSignupRow[],
  counts: SignupRunningCounts,
  ctx: NewSignupContext,
): DiscordNewEmbedPayload {
  const sections = [
    formatSection("Organization", newOrgs, formatOrgLine),
    formatSection("User", newUsers, formatUserLine),
  ].filter((s): s is string => s !== null);

  return {
    username: "etch. Growth Monitor",
    embeds: [
      {
        title: buildSignupsTitle(newUsers.length, newOrgs.length),
        description: truncate(sections.join("\n\n") || "No new signups in this interval.", 3800),
        color: newOrgs.length > 0 ? 0x16a34a : 0x0ea5e9,
        fields: [
          {
            name: "Users (Running Count)",
            value: `**${counts.totalUsers}** total | **+${counts.sessionNewUsers}** since start | **+${counts.todayUsers}** last 24h`,
            inline: false,
          },
          {
            name: "Organizations (Running Count)",
            value: `**${counts.totalOrgs}** total | **+${counts.sessionNewOrgs}** since start | **+${counts.todayOrgs}** last 24h`,
            inline: false,
          },
          { name: "Environment", value: ctx.environment, inline: true },
          { name: "Host", value: truncate(ctx.host, 128), inline: true },
          { name: "Replit Account", value: truncate(ctx.replitAccount || "unknown", 128), inline: true },
          { name: "IPv4", value: truncate(ctx.ipv4 || "unavailable", 64), inline: true },
          { name: "IPv6", value: truncate(ctx.ipv6 || "unavailable", 64), inline: true },
        ],
        footer: { text: "etch. New Users & Orgs Monitor -> #new" },
        timestamp: ctx.nowIso,
      },
    ],
  };
}
