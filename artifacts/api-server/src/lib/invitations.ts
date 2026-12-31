import { createHash, randomBytes } from "node:crypto";

export function generateInviteToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashInviteToken(rawToken: string): string {
  return createHash("sha256").update(rawToken.trim(), "utf8").digest("hex");
}

export function slugifyOrganizationName(name: string): string {
  let base = "";
  let needsSeparator = false;
  for (const character of name.trim().toLowerCase()) {
    const code = character.charCodeAt(0);
    const isAsciiAlphaNumeric =
      (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
    if (!isAsciiAlphaNumeric) {
      needsSeparator = base.length > 0;
      continue;
    }
    if (needsSeparator && base.length < 40) base += "-";
    if (base.length < 40) base += character;
    needsSeparator = false;
    if (base.length === 40) break;
  }
  if (base.endsWith("-")) base = base.slice(0, -1);
  return base.length >= 3 ? base : `org-${randomBytes(3).toString("hex")}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildInvitationEmailRaw(input: {
  companyName: string;
  toEmail: string;
  invitedByName: string;
  role: string;
  acceptUrl: string;
}): string {
  const subject = `You're invited to join ${input.companyName} on etch`;
  const html = `<!doctype html>
<html>
  <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f7f5f0;color:#171614;padding:24px;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e0d8;border-radius:10px;overflow:hidden;">
      <div style="background:#171614;color:#f7f5f0;padding:20px 24px;">
        <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#c9c3b8;">etch · Team Invitation</div>
        <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;">Join ${escapeHtml(input.companyName)}</h1>
      </div>
      <div style="padding:24px;line-height:1.6;font-size:14px;">
        <p style="margin-top:0;"><strong>${escapeHtml(input.invitedByName)}</strong> invited you to join <strong>${escapeHtml(input.companyName)}</strong> as a <strong>${escapeHtml(input.role)}</strong>.</p>
        <p style="margin:24px 0;">
          <a href="${escapeHtml(input.acceptUrl)}" style="display:inline-block;background:#df3e2e;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:6px;">Accept Invitation</a>
        </p>
        <p style="font-size:12px;color:#666057;">This invitation expires in 7 days. If you weren't expecting this invite, you can safely ignore this email.</p>
      </div>
    </div>
  </body>
</html>`;

  const rfc2822 = [
    `To: ${input.toEmail.trim()}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="UTF-8"',
    "",
    html,
  ].join("\r\n");

  return Buffer.from(rfc2822, "utf8").toString("base64url");
}
