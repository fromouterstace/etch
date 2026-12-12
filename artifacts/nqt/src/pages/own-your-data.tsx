import { Link } from "wouter";
import { ArrowLeft, ShieldCheck } from "lucide-react";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

export default function OwnYourDataPage() {
  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616]">
      <header className="sticky top-0 z-30 bg-[#161616] border-b border-white/10">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-5 sm:px-8">
          <Link
            href="/"
            className="text-[22px] font-bold tracking-[-0.04em] leading-none"
            style={DISPLAY_FONT}
          >
            <span className="text-[#E13D2A]">e</span>
            <span className="text-white">tch</span>
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white/80 transition-colors hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to home
          </Link>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-3xl px-5 sm:px-8 py-12 sm:py-16">
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mb-8 text-xs sm:text-sm text-amber-900 leading-relaxed">
          <strong>Disclaimer:</strong> This document is an informational policy template and does
          not constitute legal advice. Please consult a qualified attorney licensed in California
          for advice on specific legal or regulatory obligations.
        </div>

        <div className="mb-10 border-b border-black/10 pb-8">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#F4F3EE] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#C83E2B]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Data Ownership &amp; Trial Commitment
          </div>
          <h1
            className="mt-4 text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-[#161616]"
            style={DISPLAY_FONT}
          >
            Own Your Data Policy
          </h1>
          <p className="mt-3 text-sm text-[#52524D]">
            Effective Date: December 11, 2026 · Operated by{" "}
            <strong className="text-[#161616]">etch</strong> (unincorporated venture, California,
            USA) · Contact:{" "}
            <a
              href="mailto:glyph.rocks@gmail.com"
              className="text-[#C83E2B] underline underline-offset-2 hover:text-[#161616]"
            >
              glyph.rocks@gmail.com
            </a>
          </p>
        </div>

        <article className="space-y-8 text-sm leading-relaxed text-[#2C2C29]">
          <section className="space-y-3">
            <h2 className="text-lg font-bold text-[#161616]" style={DISPLAY_FONT}>
              1. You Own 100% of Your Data — Including Freeish Trial Data
            </h2>
            <p>
              Your organization retains complete ownership, title, and intellectual property rights
              to all data, records, files, photos, pricing, and documents that you upload, import,
              or create inside <strong>etch</strong> (&ldquo;Customer Data&rdquo;). This ownership
              applies equally to paid workspaces and to workspaces created during a{" "}
              <strong>Freeish Trial</strong>.
            </p>
            <p>
              By using etch, you grant us only a limited, non-exclusive, revocable license to host,
              process, back up, and display your Customer Data strictly as necessary to provide,
              secure, and maintain the service for your organization. We never claim ownership over
              your inventory records, supplier pricing, customer lists, or trial data.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-bold text-[#161616]" style={DISPLAY_FONT}>
              2. Data Collected During the Freeish Trial &amp; Ongoing Use
            </h2>
            <p>
              Whether you are evaluating etch during a Freeish Trial or running daily operations on
              a paid plan, the platform collects only the data required to run your workspace:
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Account &amp; Onboarding Information:</strong> Organization name, facility
                names and addresses, public showroom slug, team member names, work email addresses,
                role permissions, and sign-in identifiers.
              </li>
              <li>
                <strong>Procurement &amp; Inventory Records:</strong> Supplier profiles and points
                of contact, Birthstone material codes, container plans, uploaded supplier commercial
                invoices and packing lists (PDFs or images), bundle and slab dimensions, square
                footage, weights, slab photos, warehouse Den locations, and auditable Movement
                Memos.
              </li>
              <li>
                <strong>Sales, Client &amp; Payment Metadata:</strong> Client directory records,
                sales quotes, frozen sales invoices, discount/pricing snapshots, and payment status
                metadata. Full payment card numbers are never stored by etch; native checkouts run
                directly through your connected payment processor (BYOPP).
              </li>
              <li>
                <strong>Security &amp; Operational Logs:</strong> Essential session cookies, audit
                timestamps, and server access logs needed to enforce tenant isolation and prevent
                unauthorized access.
              </li>
            </ul>
            <p className="rounded-lg bg-[#F4F3EE] border border-black/10 px-4 py-3 text-[#161616]">
              <strong>Freeish Trial Guarantee:</strong> Any data you upload or generate while
              testing etch during your Freeish Trial belongs solely to your organization. We do not
              sell trial data, share supplier costs or customer lists with other distributors, or
              lock your trial records behind a paywall when you choose to export or leave.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-bold text-[#161616]" style={DISPLAY_FONT}>
              3. How We Use Your Data &amp; AI Processing Boundaries
            </h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Workspace Operation Only:</strong> We process Customer Data strictly to
                deliver inventory tracking, procurement planning, quoting, invoicing, reporting, and
                your optional public showroom catalog (which displays only unheld retail items you
                choose to publish — never supplier costs or private client records).
              </li>
              <li>
                <strong>No AI Model Training on Customer Data:</strong> When you initiate automated
                extraction (such as parsing a supplier invoice or packing list), your document is
                processed solely to return structured results to your workspace. Customer Data and
                trial uploads are never used to train foundation AI models.
              </li>
              <li>
                <strong>No Sale of Data &amp; Zero etch Pixels on Your Showroom:</strong> etch does
                not sell, rent, or trade Customer Data or personal information to third parties or
                data brokers. etch never places its own advertising or marketing pixels inside your
                signed-in workspace or on your customer-facing public showroom
                (<span className="font-mono text-xs">/showroom/:slug</span> or{" "}
                <span className="font-mono text-xs">/onsite-inventory</span>). You may optionally
                connect your own Google Tag Manager or Google Analytics ID during onboarding or in
                Settings so 100% of your showroom traffic analytics flows directly to your own
                account.
              </li>
              <li>
                <strong>Never Shared with Other Platform Users or Competitors:</strong> Your
                Customer Data — including supplier pricing, invoices, packing lists, inventory
                margins, client records, quotes, and trial data — is strictly isolated to your
                organization and is never shared with, disclosed to, or made accessible to other
                organizations on the platform or competing stone distributors.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-bold text-[#161616]" style={DISPLAY_FONT}>
              4. Freeish Trial Expiration, 30-Day Grace Period &amp; Data Export
            </h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Export Anytime:</strong> Authorized organization owners may export their
                workspace data (inventory, suppliers, clients, quotes, invoices, and financial
                ledgers) in standard machine-readable formats (JSON / CSV) at any time during an
                active trial, during a paid subscription, or during the post-trial grace period.
              </li>
              <li>
                <strong>30-Day Read-Only Retention After Trial Expiration:</strong> If your Freeish
                Trial ends without upgrading to a paid plan, your workspace automatically enters
                read-only mode for <strong>30 days</strong>. During this 30-day window, you can
                continue viewing and exporting all data collected during your trial, or upgrade at
                any time to restore full editing.
              </li>
              <li>
                <strong>Permanent Deletion:</strong> If you do not upgrade within 30 days after
                your trial expires — or immediately upon a verified written deletion request from an
                organization owner to{" "}
                <a
                  href="mailto:glyph.rocks@gmail.com"
                  className="text-[#C83E2B] underline underline-offset-2"
                >
                  glyph.rocks@gmail.com
                </a>{" "}
                — we permanently delete your organization&apos;s database records, uploaded
                documents, and trial data from active systems. Encrypted disaster-recovery backups
                expire automatically on their standard rolling schedule.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-bold text-[#161616]" style={DISPLAY_FONT}>
              5. Third-Party Subprocessors
            </h2>
            <p>
              To operate etch reliably, we rely on the following categories of third-party
              subprocessors, each bound to handle data only for its stated function:
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>PostgreSQL Cloud Database Host (Database Storage):</strong> Stores
                tenant-isolated application records with forced Row-Level Security (RLS) and
                encrypted connections.
              </li>
              <li>
                <strong>Cloud Object Storage (Document &amp; Photo Storage):</strong> Stores
                uploaded supplier invoices, packing lists, and slab/bundle images under
                organization-scoped paths.
              </li>
              <li>
                <strong>Anthropic / Claude (AI Document Extraction):</strong> Processes supplier
                invoices, packing lists, and verification checks initiated by your team to extract
                structured fields; not used for AI model training.
              </li>
              <li>
                <strong>Stripe &amp; Square (BYOPP Payment Processors):</strong> Processes optional
                native invoice checkouts and subscription billing; card credentials are handled
                directly by the payment processor and never stored by etch.
              </li>
              <li>
                <strong>Email Delivery Providers (SMTP / Gmail):</strong> Sends team invitations,
                branded quotes, and sales invoices triggered by your organization.
              </li>
              <li>
                <strong>Identity &amp; Sign-In Providers (Google / Microsoft / OIDC):</strong>{" "}
                Verifies user identity during login.
              </li>
              <li>
                <strong>PostHog (Product Analytics):</strong> Tracks pageviews and product usage
                events to improve platform reliability and user experience; never receives payment
                card numbers or raw supplier invoices.
              </li>
              <li>
                <strong>Google Tag Manager (etch Marketing Pages Only):</strong> Loaded strictly on
                etch&apos;s own public marketing pages (home, pricing, sign-in, and policy pages) to
                measure etch&apos;s own site performance. Never loaded on tenant workspaces or
                tenant-branded public showrooms — tenants who want showroom analytics may optionally
                add their own Google Tag ID directly to their showroom.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-bold text-[#161616]" style={DISPLAY_FONT}>
              6. Security &amp; Multi-Tenant Isolation
            </h2>
            <p>
              Every workspace in etch is isolated at both the application layer and the database
              layer using forced PostgreSQL Row-Level Security (RLS). All data in transit is
              encrypted via TLS/HTTPS, and sensitive integration credentials (such as BYOPP payment
              keys and email provider credentials) are encrypted at rest with AES-256-GCM. Role-based
              access controls restrict sensitive actions across Sales, Warehouse, Operations, Finance
              Admin, and Owner seats.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-bold text-[#161616]" style={DISPLAY_FONT}>
              7. Your Privacy Rights (Including California CCPA / CPRA)
            </h2>
            <p>
              If you are a California resident or covered under applicable data protection laws, you
              have the right to: (a) know what personal information we collect and how it is used;
              (b) request correction of inaccurate information; (c) request a portable copy of your
              data; (d) request deletion of your personal information and trial data; and (e)
              exercise these rights without discrimination. Submit any request to{" "}
              <a
                href="mailto:glyph.rocks@gmail.com"
                className="text-[#C83E2B] underline underline-offset-2"
              >
                glyph.rocks@gmail.com
              </a>
              .
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-bold text-[#161616]" style={DISPLAY_FONT}>
              8. Cookies, Eligibility, Changes &amp; Governing Law
            </h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Cookies:</strong> etch uses essential session cookies to keep you signed in
                and preserve your active organization context. We do not use third-party advertising
                trackers.
              </li>
              <li>
                <strong>Minimum Age:</strong> etch is a business operating system intended for
                individuals 18 years of age or older. We do not knowingly collect personal data from
                minors.
              </li>
              <li>
                <strong>Policy Updates:</strong> If we make material changes to this Own Your Data
                Policy, we will provide at least 15 days&apos; advance notice via email or an
                in-app banner before the changes take effect.
              </li>
              <li>
                <strong>Governing Law:</strong> This policy is governed by the laws of the{" "}
                <strong>State of California, United States</strong>, without regard to conflict of
                law principles.
              </li>
            </ul>
          </section>
        </article>
      </main>

      <footer className="bg-[#0E0E0E] border-t border-white/10 py-6 text-white">
        <div className="mx-auto flex max-w-3xl flex-col items-center justify-between gap-3 px-5 sm:flex-row sm:px-8 text-[12px] text-white/60">
          <Link href="/" className="transition-colors hover:text-white">
            Home
          </Link>
          <a href="mailto:glyph.rocks@gmail.com" className="transition-colors hover:text-white">
            glyph.rocks@gmail.com
          </a>
          <p>© 2026 etch · California, USA</p>
        </div>
      </footer>
    </div>
  );
}
