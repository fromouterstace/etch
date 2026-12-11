import { ReplitConnectors } from "@replit/connectors-sdk";

export type QuoteEmailPayload = {
  companyName?: string;
  toEmail: string;
  clientName: string;
  quoteCode: string;
  salesRepName: string;
  salesRepInitials: string;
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

export function buildQuoteEmailRaw(input: QuoteEmailPayload): string {
  const companyName = input.companyName?.trim() || "Texas Counter Fitters";
  const subject = `${companyName} — Sales Quote ${input.quoteCode}`;
  const rowsHtml = input.lineItems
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

  const discountRow =
    input.discountTotal > 0
      ? `<tr>
          <td style="padding:6px 12px;color:#666057;">Discount</td>
          <td style="padding:6px 12px;text-align:right;font-family:monospace;color:#b91c1c;">-${fmtUsd(input.discountTotal)}</td>
        </tr>`
      : "";

  const salesTaxRow =
    (input.salesTaxAmount ?? 0) > 0
      ? `<tr>
          <td style="padding:6px 12px;color:#666057;">Sales Tax (${input.salesTaxRatePercent ?? 0}%)</td>
          <td style="padding:6px 12px;text-align:right;font-family:monospace;">${fmtUsd(input.salesTaxAmount ?? 0)}</td>
        </tr>`
      : "";

  const processingFeeRow =
    (input.processingFeeAmount ?? 0) > 0
      ? `<tr>
          <td style="padding:6px 12px;color:#666057;">Payment Processing Fee (${input.paymentProcessingFeePercent ?? 0}%)</td>
          <td style="padding:6px 12px;text-align:right;font-family:monospace;">${fmtUsd(input.processingFeeAmount ?? 0)}</td>
        </tr>`
      : "";

  const cashTotal =
    input.cashTotal ?? Math.round((input.totalAmount - (input.processingFeeAmount ?? 0)) * 100) / 100;

  const cashHighlightRow =
    (input.processingFeeAmount ?? 0) > 0
      ? `<tr style="background:#f0fdf4;border-top:1px solid #bbf7d0;">
          <td style="padding:10px 12px;font-weight:700;color:#166534;">Cash Price (No Processing Fee)</td>
          <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:700;font-size:15px;color:#166534;">${fmtUsd(cashTotal)}</td>
        </tr>`
      : "";

  const paymentButtonHtml = input.paymentUrl
    ? `<div style="margin:20px 0 0;text-align:center;">
        <a href="${escapeHtml(input.paymentUrl)}" style="display:inline-block;background:#171614;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-size:14px;font-weight:600;">
          Pay Quote Online${input.paymentProviderName ? ` via ${escapeHtml(input.paymentProviderName)}` : ""}
        </a>
      </div>`
    : "";

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f7f5f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#171614;">
    <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2dfd8;border-radius:12px;overflow:hidden;">
      <div style="background:#171614;color:#f7f5f0;padding:20px 24px;">
        <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#c9c3b8;">${escapeHtml(companyName)} · Natural Stone Sales Quote</div>
        <div style="font-size:22px;font-weight:700;margin-top:4px;font-family:monospace;">${escapeHtml(input.quoteCode)}</div>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 12px;font-size:14px;">Hi ${escapeHtml(input.clientName)},</p>
        <p style="margin:0 0 18px;font-size:14px;color:#4f4a43;line-height:1.5;">
          Thank you for visiting ${escapeHtml(companyName)}. Your selected natural stone slabs have been reserved under Quote Den
          <strong style="font-family:monospace;">2.11.${escapeHtml(input.quoteCode)}</strong>.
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
          ${discountRow}
          ${salesTaxRow}
          ${processingFeeRow}
          <tr style="border-top:2px solid #171614;">
            <td style="padding:10px 12px;font-weight:700;">Total Quote (Card / Payment Processor)</td>
            <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:700;font-size:16px;">${fmtUsd(input.totalAmount)}</td>
          </tr>
          ${cashHighlightRow}
        </table>
        ${paymentButtonHtml}
        <p style="margin:20px 0 0;font-size:13px;color:#666057;">
          Prepared by <strong>${escapeHtml(input.salesRepName)}</strong> (${escapeHtml(input.salesRepInitials)}) · ${escapeHtml(companyName)}
        </p>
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

export type InvoiceEmailPayload = Omit<QuoteEmailPayload, "quoteCode"> & {
  invoiceCode: string;
  quoteCode: string;
  paymentUrl?: string | null;
  paymentProviderName?: string | null;
};

export function buildInvoiceEmailRaw(input: InvoiceEmailPayload): string {
  const companyName = input.companyName?.trim() || "Texas Counter Fitters";
  const subject = `${companyName} — Sales Invoice ${input.invoiceCode}`;
  const rowsHtml = input.lineItems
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

  const discountRow =
    input.discountTotal > 0
      ? `<tr>
          <td style="padding:6px 12px;color:#666057;">Discount</td>
          <td style="padding:6px 12px;text-align:right;font-family:monospace;color:#b91c1c;">-${fmtUsd(input.discountTotal)}</td>
        </tr>`
      : "";

  const salesTaxRow =
    (input.salesTaxAmount ?? 0) > 0
      ? `<tr>
          <td style="padding:6px 12px;color:#666057;">Sales Tax (${input.salesTaxRatePercent ?? 0}%)</td>
          <td style="padding:6px 12px;text-align:right;font-family:monospace;">${fmtUsd(input.salesTaxAmount ?? 0)}</td>
        </tr>`
      : "";

  const processingFeeRow =
    (input.processingFeeAmount ?? 0) > 0
      ? `<tr>
          <td style="padding:6px 12px;color:#666057;">Payment Processing Fee (${input.paymentProcessingFeePercent ?? 0}%)</td>
          <td style="padding:6px 12px;text-align:right;font-family:monospace;">${fmtUsd(input.processingFeeAmount ?? 0)}</td>
        </tr>`
      : "";

  const cashTotal =
    input.cashTotal ?? Math.round((input.totalAmount - (input.processingFeeAmount ?? 0)) * 100) / 100;

  const cashHighlightRow =
    (input.processingFeeAmount ?? 0) > 0
      ? `<tr style="background:#f0fdf4;border-top:1px solid #bbf7d0;">
          <td style="padding:10px 12px;font-weight:700;color:#166534;">Cash Price (No Processing Fee)</td>
          <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:700;font-size:15px;color:#166534;">${fmtUsd(cashTotal)}</td>
        </tr>`
      : "";

  const paymentButtonHtml = input.paymentUrl
    ? `<div style="margin:20px 0 0;text-align:center;">
        <a href="${escapeHtml(input.paymentUrl)}" style="display:inline-block;background:#171614;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-size:14px;font-weight:600;">
          Pay Invoice Online${input.paymentProviderName ? ` via ${escapeHtml(input.paymentProviderName)}` : ""}
        </a>
      </div>`
    : "";

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f7f5f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#171614;">
    <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2dfd8;border-radius:12px;overflow:hidden;">
      <div style="background:#171614;color:#f7f5f0;padding:20px 24px;">
        <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#c9c3b8;">${escapeHtml(companyName)} · Final Sales Invoice</div>
        <div style="font-size:22px;font-weight:700;margin-top:4px;font-family:monospace;">${escapeHtml(input.invoiceCode)}</div>
        <div style="font-size:11px;color:#c9c3b8;margin-top:4px;font-family:monospace;">From Sales Quote ${escapeHtml(input.quoteCode)}</div>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 12px;font-size:14px;">Hi ${escapeHtml(input.clientName)},</p>
        <p style="margin:0 0 18px;font-size:14px;color:#4f4a43;line-height:1.5;">
          Your Sales Invoice is finalized and all attached natural stone slabs are now assigned to Invoice Den
          <strong style="font-family:monospace;">2.12.${escapeHtml(input.invoiceCode)}</strong>.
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
          ${discountRow}
          ${salesTaxRow}
          ${processingFeeRow}
          <tr style="border-top:2px solid #171614;">
            <td style="padding:10px 12px;font-weight:700;">Final Invoice Total (Card / Payment Processor)</td>
            <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:700;font-size:16px;">${fmtUsd(input.totalAmount)}</td>
          </tr>
          ${cashHighlightRow}
        </table>
        ${paymentButtonHtml}
        <p style="margin:20px 0 0;font-size:13px;color:#666057;">
          Prepared by <strong>${escapeHtml(input.salesRepName)}</strong> (${escapeHtml(input.salesRepInitials)}) · ${escapeHtml(companyName)}
        </p>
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

export async function sendSalesInvoiceEmail(input: InvoiceEmailPayload): Promise<QuoteEmailResult> {
  try {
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

    const raw = buildInvoiceEmailRaw(input);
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
        toEmail: input.toEmail,
        error: `Gmail send failed (HTTP ${res.status}): ${errText.slice(0, 240)}`,
      };
    }

    const data = (await res.json()) as { id?: string };
    return {
      sent: true,
      messageId: data.id ?? null,
      fromEmail,
      toEmail: input.toEmail,
      error: null,
    };
  } catch (err) {
    return {
      sent: false,
      messageId: null,
      fromEmail: null,
      toEmail: input.toEmail,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function sendSalesQuoteEmail(input: QuoteEmailPayload): Promise<QuoteEmailResult> {
  try {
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

    const raw = buildQuoteEmailRaw(input);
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
        toEmail: input.toEmail,
        error: `Gmail send failed (HTTP ${res.status}): ${errText.slice(0, 240)}`,
      };
    }

    const data = (await res.json()) as { id?: string };
    return {
      sent: true,
      messageId: data.id ?? null,
      fromEmail,
      toEmail: input.toEmail,
      error: null,
    };
  } catch (err) {
    return {
      sent: false,
      messageId: null,
      fromEmail: null,
      toEmail: input.toEmail,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
