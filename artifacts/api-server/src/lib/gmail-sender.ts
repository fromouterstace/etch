import { eq } from "drizzle-orm";
import { ReplitConnectors } from "@replit/connectors-sdk";
import {
  db,
  emailProviderConfigsTable,
  organizationsTable,
  withTenantTransaction,
} from "@workspace/db";
import { decryptCredentials } from "./payment-providers";

export type QuoteEmailPayload = {
  organizationId?: number;
  organizationSlug?: string;
  companyName?: string;
  companyAddress?: string | null;
  companyPhone?: string | null;
  companyWebsite?: string | null;
  toEmail: string;
  clientName: string;
  quoteCode: string;
  quoteDen?: string | null;
  salesRepName: string;
  salesRepInitials: string;
  salesRepEmail?: string | null;
  subtotal: number;
  discountTotal: number;
  salesTaxRatePercent?: number;
  salesTaxAmount?: number;
  cashTotal?: number;
  paymentProcessingFeePercent?: number;
  processingFeeAmount?: number;
  totalAmount: number;
  paymentUrl?: string | null;
  paymentProviderName?: string | null;
  lineItems: Array<{
    qbrSlabId: string | null;
    description: string;
    amount: number;
    lineType: string;
  }>;
};

export type QuoteEmailResult = {
  sent: boolean;
  messageId: string | null;
  fromEmail: string | null;
  toEmail: string;
  error: string | null;
};

function fmtUsd(amount: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function lineItemsHtml(input: QuoteEmailPayload): string {
  return input.lineItems
    .filter((item) => item.lineType === "inventory")
    .map((item) => {
      const label = item.qbrSlabId
        ? `<div style="font-family:monospace;font-size:12px;color:#555;">${escapeHtml(item.qbrSlabId)}</div><div>${escapeHtml(item.description)}</div>`
        : `<div>${escapeHtml(item.description)}</div>`;
      return `<tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e7e5e0;">${label}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e7e5e0;text-align:right;font-family:monospace;white-space:nowrap;">${fmtUsd(item.amount)}</td>
      </tr>`;
    })
    .join("");
}

function discountRow(input: QuoteEmailPayload): string {
  return input.discountTotal > 0
    ? `<tr>
        <td style="padding:6px 12px;color:#666057;">Discount</td>
        <td style="padding:6px 12px;text-align:right;font-family:monospace;color:#b91c1c;">-${fmtUsd(input.discountTotal)}</td>
      </tr>`
    : "";
}

function salesTaxRow(input: QuoteEmailPayload): string {
  return (input.salesTaxAmount ?? 0) > 0
    ? `<tr>
        <td style="padding:6px 12px;color:#666057;">Sales Tax (${input.salesTaxRatePercent ?? 0}%)</td>
        <td style="padding:6px 12px;text-align:right;font-family:monospace;">${fmtUsd(input.salesTaxAmount ?? 0)}</td>
      </tr>`
    : "";
}

function processingFeeRow(input: QuoteEmailPayload): string {
  return (input.processingFeeAmount ?? 0) > 0
    ? `<tr>
        <td style="padding:6px 12px;color:#666057;">Payment Processing Fee (${input.paymentProcessingFeePercent ?? 0}%)</td>
        <td style="padding:6px 12px;text-align:right;font-family:monospace;">${fmtUsd(input.processingFeeAmount ?? 0)}</td>
      </tr>`
    : "";
}

function cashTotal(input: QuoteEmailPayload): number {
  return input.cashTotal ?? Math.round((input.totalAmount - (input.processingFeeAmount ?? 0)) * 100) / 100;
}

function cashHighlightRow(input: QuoteEmailPayload): string {
  return (input.processingFeeAmount ?? 0) > 0
    ? `<tr style="background:#f0fdf4;border-top:1px solid #bbf7d0;">
        <td style="padding:10px 12px;font-weight:700;color:#166534;">Cash Price (No Processing Fee)</td>
        <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:700;font-size:15px;color:#166534;">${fmtUsd(cashTotal(input))}</td>
      </tr>`
    : "";
}

function encodeMimeSubject(subject: string): string {
  return /[^\x20-\x7E]/.test(subject)
    ? `=?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`
    : subject;
}

function decodeMimeSubject(raw: string): string {
  const match = raw.match(/^=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/i);
  return match ? Buffer.from(match[1], "base64").toString("utf8") : raw;
}

function paymentButtonHtml(input: QuoteEmailPayload, documentType: "Quote" | "Invoice"): string {
  if (!input.paymentUrl) return "";
  const safeUrl = escapeHtml(input.paymentUrl);
  return `<div style="margin:22px 0 0;padding:16px;background:#f7f5f0;border:1px solid #e2dfd8;border-radius:10px;text-align:center;">
        <a href="${safeUrl}" style="display:inline-block;background:#171614;color:#ffffff;text-decoration:none;padding:12px 26px;border-radius:8px;font-size:14px;font-weight:600;">
          Pay ${documentType} Online${input.paymentProviderName ? ` via ${escapeHtml(input.paymentProviderName)}` : ""}
        </a>
        <div style="margin-top:8px;font-size:11px;color:#666057;word-break:break-all;">
          Direct payment link: <a href="${safeUrl}" style="color:#171614;">${safeUrl}</a>
        </div>
      </div>`;
}

function emailFooterHtml(input: QuoteEmailPayload, companyName: string): string {
  const repEmail = input.salesRepEmail?.trim();
  const repContact = repEmail
    ? ` &middot; <a href="mailto:${escapeHtml(repEmail)}" style="color:#171614;text-decoration:underline;">${escapeHtml(repEmail)}</a>`
    : input.salesRepInitials
      ? ` (${escapeHtml(input.salesRepInitials)})`
      : "";
  const companyMetaParts = [
    input.companyAddress?.trim(),
    input.companyPhone?.trim(),
    input.companyWebsite?.trim(),
  ].filter((part): part is string => Boolean(part));
  const companyMetaLine = companyMetaParts.length > 0
    ? `<div style="margin-top:6px;font-size:12px;color:#666057;">${companyMetaParts.map(escapeHtml).join(" &middot; ")}</div>`
    : "";
  return `<div style="margin-top:22px;padding-top:16px;border-top:1px solid #e7e5e0;font-size:13px;color:#4f4a43;">
        <div>Prepared by <strong>${escapeHtml(input.salesRepName)}</strong>${repContact}</div>
        <div style="margin-top:4px;font-weight:600;color:#171614;">${escapeHtml(companyName)}</div>
        ${companyMetaLine}
      </div>`;
}

function buildRfc2822Message(params: {
  toEmail: string;
  replyTo?: string | null;
  subject: string;
  html: string;
}): string {
  const headers = [
    `To: ${params.toEmail.trim()}`,
    ...(params.replyTo?.trim() ? [`Reply-To: ${params.replyTo.trim()}`] : []),
    `Subject: ${encodeMimeSubject(params.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="UTF-8"',
    "",
    params.html,
  ];
  return Buffer.from(headers.join("\r\n"), "utf8").toString("base64url");
}

function clientFirstName(fullName: string): string {
  const trimmed = fullName.trim();
  if (!trimmed) return "there";
  return trimmed.split(/\s+/)[0] || trimmed;
}

export function buildQuoteEmailRaw(input: QuoteEmailPayload): string {
  const companyName = input.companyName?.trim() || "Texas Counter Fitters";
  const firstName = clientFirstName(input.clientName);
  const subject = `👋 ${firstName} - ${companyName} Sales Quote ${input.quoteCode}`;
  const rowsHtml = lineItemsHtml(input);
  const discount = discountRow(input);
  const tax = salesTaxRow(input);
  const processingFee = processingFeeRow(input);
  const cashHighlight = cashHighlightRow(input);
  const paymentButton = paymentButtonHtml(input, "Quote");
  const footer = emailFooterHtml(input, companyName);

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f7f5f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#171614;">
    <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2dfd8;border-radius:12px;overflow:hidden;">
      <div style="background:#171614;color:#f7f5f0;padding:20px 24px;">
        <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#c9c3b8;">${escapeHtml(companyName)} · Natural Stone Sales Quote</div>
        <div style="font-size:22px;font-weight:700;margin-top:4px;font-family:monospace;">${escapeHtml(input.quoteCode)}</div>
        ${input.companyAddress?.trim() ? `<div style="font-size:11px;color:#c9c3b8;margin-top:6px;">${escapeHtml(input.companyAddress.trim())}</div>` : ""}
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 12px;font-size:14px;">Hi ${escapeHtml(input.clientName)},</p>
        <p style="margin:0 0 18px;font-size:14px;color:#4f4a43;line-height:1.5;">
          Thank you for visiting ${escapeHtml(companyName)}. Your selected natural stone slabs have been reserved under Quote Den
          <strong style="font-family:monospace;">${escapeHtml(input.quoteDen ?? `2.0.4.${input.quoteCode}`)}</strong>.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px;">
          <thead>
            <tr style="background:#f7f5f0;text-align:left;">
              <th style="padding:8px 12px;font-weight:600;">Slab / Line Item</th>
              <th style="padding:8px 12px;font-weight:600;text-align:right;">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          <tr>
            <td style="padding:6px 12px;color:#666057;">Subtotal</td>
            <td style="padding:6px 12px;text-align:right;font-family:monospace;">${fmtUsd(input.subtotal)}</td>
          </tr>
          ${discount}
          ${tax}
          ${processingFee}
          <tr style="border-top:2px solid #171614;">
            <td style="padding:10px 12px;font-weight:700;">Total Quote (Card / Payment Processor)</td>
            <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:700;font-size:16px;">${fmtUsd(input.totalAmount)}</td>
          </tr>
          ${cashHighlight}
        </table>
        ${paymentButton}
        ${footer}
      </div>
    </div>
  </body>
</html>`;

  return buildRfc2822Message({
    toEmail: input.toEmail,
    replyTo: input.salesRepEmail,
    subject,
    html,
  });
}

export type InvoiceEmailPayload = Omit<QuoteEmailPayload, "quoteCode"> & {
  invoiceCode: string;
  quoteCode: string;
  invoiceDen?: string | null;
  paymentUrl?: string | null;
  paymentProviderName?: string | null;
};

export function buildInvoiceEmailRaw(input: InvoiceEmailPayload): string {
  const companyName = input.companyName?.trim() || "Texas Counter Fitters";
  const subject = `${companyName} — Sales Invoice ${input.invoiceCode}`;
  const rowsHtml = lineItemsHtml(input);
  const discount = discountRow(input);
  const tax = salesTaxRow(input);
  const processingFee = processingFeeRow(input);
  const cashHighlight = cashHighlightRow(input);
  const paymentButton = paymentButtonHtml(input, "Invoice");
  const footer = emailFooterHtml(input, companyName);

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f7f5f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#171614;">
    <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2dfd8;border-radius:12px;overflow:hidden;">
      <div style="background:#171614;color:#f7f5f0;padding:20px 24px;">
        <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#c9c3b8;">${escapeHtml(companyName)} · Final Sales Invoice</div>
        <div style="font-size:22px;font-weight:700;margin-top:4px;font-family:monospace;">${escapeHtml(input.invoiceCode)}</div>
        <div style="font-size:11px;color:#c9c3b8;margin-top:4px;font-family:monospace;">From Sales Quote ${escapeHtml(input.quoteCode)}</div>
        ${input.companyAddress?.trim() ? `<div style="font-size:11px;color:#c9c3b8;margin-top:4px;">${escapeHtml(input.companyAddress.trim())}</div>` : ""}
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 12px;font-size:14px;">Hi ${escapeHtml(input.clientName)},</p>
        <p style="margin:0 0 18px;font-size:14px;color:#4f4a43;line-height:1.5;">
          Your Sales Invoice is finalized and all attached natural stone slabs are now assigned to Invoice Den
          <strong style="font-family:monospace;">${escapeHtml(input.invoiceDen ?? `2.0.5.${input.invoiceCode}`)}</strong>.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px;">
          <thead>
            <tr style="background:#f7f5f0;text-align:left;">
              <th style="padding:8px 12px;font-weight:600;">Slab / Line Item</th>
              <th style="padding:8px 12px;font-weight:600;text-align:right;">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          <tr>
            <td style="padding:6px 12px;color:#666057;">Subtotal</td>
            <td style="padding:6px 12px;text-align:right;font-family:monospace;">${fmtUsd(input.subtotal)}</td>
          </tr>
          ${discount}
          ${tax}
          ${processingFee}
          <tr style="border-top:2px solid #171614;">
            <td style="padding:10px 12px;font-weight:700;">Final Invoice Total (Card / Payment Processor)</td>
            <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:700;font-size:16px;">${fmtUsd(input.totalAmount)}</td>
          </tr>
          ${cashHighlight}
        </table>
        ${paymentButton}
        ${footer}
      </div>
    </div>
  </body>
</html>`;

  return buildRfc2822Message({
    toEmail: input.toEmail,
    replyTo: input.salesRepEmail,
    subject,
    html,
  });
}

async function sendViaWorkspaceGmail(raw: string, toEmail: string): Promise<QuoteEmailResult> {
  const connectors = new ReplitConnectors();
  let fromEmail: string | null = null;
  try {
    const profileRes = await connectors.proxy("google-mail", "/gmail/v1/users/me/profile", {
      method: "GET",
    });
    if (profileRes.ok) {
      const profile = (await profileRes.json()) as { emailAddress?: string };
      fromEmail = profile.emailAddress ?? null;
    }
  } catch {
    fromEmail = null;
  }

  const res = await connectors.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ raw }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    return {
      sent: false,
      messageId: null,
      fromEmail,
      toEmail,
      error: `Gmail send failed (HTTP ${res.status}): ${errText.slice(0, 240)}`,
    };
  }

  const data = (await res.json()) as { id?: string };
  return {
    sent: true,
    messageId: data.id ?? null,
    fromEmail,
    toEmail,
    error: null,
  };
}

function decodeRawEmailParts(rawBase64Url: string): { subject: string; html: string } {
  const decoded = Buffer.from(rawBase64Url, "base64url").toString("utf8");
  const sep = decoded.indexOf("\r\n\r\n");
  const headerBlock = sep >= 0 ? decoded.slice(0, sep) : "";
  const html = sep >= 0 ? decoded.slice(sep + 4) : decoded;
  const subjectMatch = headerBlock.match(/^Subject:\s*(.+)$/m);
  return {
    subject: subjectMatch?.[1] ? decodeMimeSubject(subjectMatch[1].trim()) : "Sales Document",
    html,
  };
}

type TenantEmailConfig = typeof emailProviderConfigsTable.$inferSelect;
type EmailCredentials = Record<string, string>;

function emailFailure(toEmail: string, fromEmail: string | null, error: string): QuoteEmailResult {
  return { sent: false, messageId: null, fromEmail, toEmail, error };
}

function emailSuccess(
  toEmail: string,
  fromEmail: string | null,
  messageId: string | null,
): QuoteEmailResult {
  return { sent: true, messageId, fromEmail, toEmail, error: null };
}

async function sendViaResend(
  config: TenantEmailConfig,
  credentials: EmailCredentials,
  fromHeader: string,
  toEmail: string,
  subject: string,
  html: string,
): Promise<QuoteEmailResult> {
  const apiKey = credentials.apiKey?.trim();
  if (!apiKey) return emailFailure(toEmail, config.fromEmail, "Resend API key is not configured in /settings.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: fromHeader,
      to: [toEmail],
      reply_to: config.replyToEmail || undefined,
      subject,
      html,
    }),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => `HTTP ${response.status}`);
    return emailFailure(toEmail, config.fromEmail, `Resend send failed (HTTP ${response.status}): ${text.slice(0, 220)}`);
  }
  const data = (await response.json()) as { id?: string };
  return emailSuccess(toEmail, config.fromEmail, data.id ?? null);
}

async function sendViaPostmark(
  config: TenantEmailConfig,
  credentials: EmailCredentials,
  fromHeader: string,
  toEmail: string,
  subject: string,
  html: string,
): Promise<QuoteEmailResult> {
  const serverToken = credentials.serverToken?.trim();
  if (!serverToken) {
    return emailFailure(toEmail, config.fromEmail, "Postmark Server Token is not configured in /settings.");
  }
  const response = await fetch("https://api.postmarkapp.com/email", {
    method: "POST",
    headers: {
      "X-Postmark-Server-Token": serverToken,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      From: fromHeader,
      To: toEmail,
      ReplyTo: config.replyToEmail || undefined,
      Subject: subject,
      HtmlBody: html,
    }),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => `HTTP ${response.status}`);
    return emailFailure(toEmail, config.fromEmail, `Postmark send failed (HTTP ${response.status}): ${text.slice(0, 220)}`);
  }
  const data = (await response.json()) as { MessageID?: string };
  return emailSuccess(toEmail, config.fromEmail, data.MessageID ?? null);
}

async function sendWithTenantProvider(
  organizationId: number | undefined,
  toEmail: string,
  rawBase64Url: string,
): Promise<QuoteEmailResult | null> {
  if (organizationId == null) return null;
  const [config] = await withTenantTransaction(organizationId, async () =>
    db
      .select()
      .from(emailProviderConfigsTable)
      .where(eq(emailProviderConfigsTable.organizationId, organizationId))
      .limit(1),
  );
  if (!config || !config.enabled || config.provider === "workspace_gmail") return null;

  const credentials = config.encryptedCredentials
    ? decryptCredentials(config.encryptedCredentials)
    : {};
  const { subject, html } = decodeRawEmailParts(rawBase64Url);
  const fromHeader = config.fromEmail
    ? config.fromName ? `${config.fromName} <${config.fromEmail}>` : config.fromEmail
    : null;
  if (!fromHeader) {
    return emailFailure(
      toEmail,
      null,
      `Configured email provider (${config.provider}) is missing a From Email address in /settings.`,
    );
  }
  if (config.provider === "resend") {
    return sendViaResend(config, credentials, fromHeader, toEmail, subject, html);
  }
  if (config.provider === "postmark") {
    return sendViaPostmark(config, credentials, fromHeader, toEmail, subject, html);
  }
  return null;
}

export async function deliverTenantEmail(params: {
  organizationId?: number;
  toEmail: string;
  rawBase64Url: string;
}): Promise<QuoteEmailResult> {
  try {
    const tenantResult = await sendWithTenantProvider(
      params.organizationId,
      params.toEmail,
      params.rawBase64Url,
    );
    if (tenantResult) return tenantResult;
    return await sendViaWorkspaceGmail(params.rawBase64Url, params.toEmail);
  } catch (err) {
    return {
      sent: false,
      messageId: null,
      fromEmail: null,
      toEmail: params.toEmail,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function enrichOrgContact<T extends QuoteEmailPayload>(input: T): Promise<T> {
  if (input.organizationId == null) return input;
  if (input.companyAddress !== undefined && input.companyPhone !== undefined && input.companyWebsite !== undefined) {
    return input;
  }
  const [org] = await db
    .select({
      companyAddress: organizationsTable.companyAddress,
      phoneNumber: organizationsTable.phoneNumber,
      websiteUrl: organizationsTable.websiteUrl,
    })
    .from(organizationsTable)
    .where(eq(organizationsTable.id, input.organizationId))
    .limit(1);
  if (!org) return input;
  return {
    ...input,
    companyAddress: input.companyAddress ?? org.companyAddress ?? null,
    companyPhone: input.companyPhone ?? org.phoneNumber ?? null,
    companyWebsite: input.companyWebsite ?? org.websiteUrl ?? null,
  };
}

export async function sendSalesInvoiceEmail(input: InvoiceEmailPayload): Promise<QuoteEmailResult> {
  const enriched = await enrichOrgContact(input);
  return deliverTenantEmail({
    organizationId: enriched.organizationId,
    toEmail: enriched.toEmail,
    rawBase64Url: buildInvoiceEmailRaw(enriched),
  });
}

export async function sendSalesQuoteEmail(input: QuoteEmailPayload): Promise<QuoteEmailResult> {
  const enriched = await enrichOrgContact(input);
  return deliverTenantEmail({
    organizationId: enriched.organizationId,
    toEmail: enriched.toEmail,
    rawBase64Url: buildQuoteEmailRaw(enriched),
  });
}
