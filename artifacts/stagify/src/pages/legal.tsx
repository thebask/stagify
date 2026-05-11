import { Link } from "wouter";
import { Sparkles, ArrowLeft } from "lucide-react";

const EFFECTIVE_DATE = "May 11, 2026";

function LegalShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b">
        <div className="max-w-3xl mx-auto px-6 py-5 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-foreground font-serif text-xl">
            <Sparkles className="w-5 h-5 text-primary" /> Stagify
          </Link>
          <Link href="/" className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
            <ArrowLeft className="w-4 h-4" /> Back home
          </Link>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-6 py-16">
        <h1 className="text-4xl font-serif text-foreground mb-2">{title}</h1>
        <p className="text-sm text-muted-foreground mb-12">Effective date: {EFFECTIVE_DATE}</p>
        <div className="prose prose-neutral max-w-none [&_h2]:font-serif [&_h2]:text-2xl [&_h2]:mt-10 [&_h2]:mb-3 [&_h2]:text-foreground [&_h3]:font-serif [&_h3]:text-lg [&_h3]:mt-6 [&_h3]:mb-2 [&_p]:leading-relaxed [&_p]:text-foreground/80 [&_p]:mb-4 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:space-y-1.5 [&_ul]:text-foreground/80 [&_ul]:mb-4 [&_a]:text-primary [&_a]:underline">
          {children}
        </div>
      </main>
    </div>
  );
}

export function PrivacyPolicy() {
  return (
    <LegalShell title="Privacy Policy">
      <p>
        This Privacy Policy explains what personal information Stagify ("we", "us", "our")
        collects when you use our virtual home staging service at stagify.app, and how we use,
        share, and protect it. We are committed to GDPR (EU/EEA), UK GDPR, and CCPA (California)
        compliance.
      </p>

      <h2>1. Who we are</h2>
      <p>Stagify is operated by the entity identified at the bottom of this policy. For privacy questions, contact <a href="mailto:privacy@stagify.app">privacy@stagify.app</a>.</p>

      <h2>2. What we collect</h2>
      <h3>Account data</h3>
      <ul>
        <li>Email address and authentication identifiers (via Clerk).</li>
        <li>Credit balance and transaction history.</li>
      </ul>
      <h3>Content you upload</h3>
      <ul>
        <li>Photos of properties you upload to be staged.</li>
        <li>Optional notes and project names you provide.</li>
      </ul>
      <h3>Payment data</h3>
      <ul>
        <li>Stripe handles all card data — we never see or store your card number.</li>
        <li>We store the Stripe customer ID and session ID for receipt and refund handling.</li>
      </ul>
      <h3>Usage data</h3>
      <ul>
        <li>If you accept analytics cookies: pages visited, actions taken, browser/device info.</li>
        <li>Server logs (IP, user agent, request paths) kept up to 30 days for security and debugging.</li>
      </ul>

      <h2>3. How we use it</h2>
      <ul>
        <li>To provide the staging service: AI analysis of your photos, render generation, delivery.</li>
        <li>To process payments and send transactional emails (receipts, job-ready notifications).</li>
        <li>To improve the product (only with your analytics consent).</li>
        <li>To prevent fraud and abuse.</li>
      </ul>

      <h2>4. Legal basis (GDPR)</h2>
      <ul>
        <li><strong>Contract:</strong> processing your photos to deliver the service.</li>
        <li><strong>Legitimate interest:</strong> security, fraud prevention, basic server logs.</li>
        <li><strong>Consent:</strong> optional analytics cookies, marketing emails (if you opt in).</li>
        <li><strong>Legal obligation:</strong> tax records for purchases.</li>
      </ul>

      <h2>5. Sub-processors</h2>
      <ul>
        <li><strong>OpenAI</strong> — AI vision analysis and image generation. Photos are sent to OpenAI APIs; no training is performed on your data.</li>
        <li><strong>Clerk</strong> — authentication.</li>
        <li><strong>Stripe</strong> — payment processing.</li>
        <li><strong>Resend</strong> — transactional email delivery.</li>
        <li><strong>Google Cloud Storage</strong> — encrypted object storage for your photos and renders.</li>
        <li><strong>PostHog</strong> — product analytics, only if you accept analytics cookies.</li>
        <li><strong>Sentry</strong> — error monitoring (no user content, only stack traces).</li>
      </ul>

      <h2>6. Data retention</h2>
      <ul>
        <li>Uploaded and generated photos: kept until you delete the project, or you delete your account.</li>
        <li>Account and credit transaction records: kept while your account is active and up to 7 years after closure for accounting purposes.</li>
        <li>Server logs: 30 days.</li>
      </ul>

      <h2>7. Your rights</h2>
      <p>Under GDPR/UK GDPR you have the right to access, rectify, erase, restrict, port, and object to processing of your personal data. Under CCPA you have the right to know, delete, and opt out of sale (we do not sell your data).</p>
      <p>You can exercise these rights directly from the <Link href="/app/account">Account page</Link>:</p>
      <ul>
        <li><strong>Export</strong> downloads a JSON copy of all your data.</li>
        <li><strong>Delete account</strong> permanently removes your account, all projects, photos, and renders.</li>
      </ul>
      <p>You can also email <a href="mailto:privacy@stagify.app">privacy@stagify.app</a>. We respond within 30 days.</p>

      <h2>8. International transfers</h2>
      <p>Your data may be processed in the United States. Where required, we rely on Standard Contractual Clauses with our sub-processors.</p>

      <h2>9. Security</h2>
      <p>Data is encrypted in transit (TLS) and at rest. Access is restricted to authorised personnel. We follow industry best practice but cannot guarantee absolute security.</p>

      <h2>10. Children</h2>
      <p>Stagify is not intended for users under 16. We do not knowingly collect data from children.</p>

      <h2>11. Changes</h2>
      <p>We will notify you by email of material changes to this policy.</p>

      <h2>12. Contact</h2>
      <p>Stagify · privacy@stagify.app</p>
    </LegalShell>
  );
}

export function TermsOfService() {
  return (
    <LegalShell title="Terms of Service">
      <p>
        These Terms of Service ("Terms") govern your use of Stagify ("Service"). By creating an
        account or purchasing credits, you agree to these Terms.
      </p>

      <h2>1. The Service</h2>
      <p>Stagify uses AI to virtually stage photos of real estate. Outputs are clearly marked as virtually staged and are intended for use by licensed real estate professionals in compliance with applicable disclosure rules (including NAR and MLS).</p>

      <h2>2. Eligibility</h2>
      <p>You must be at least 18 years old and able to enter into a binding contract.</p>

      <h2>3. Your content</h2>
      <p>You retain ownership of the photos you upload and the renders we generate for you.</p>
      <p>You grant Stagify a limited licence to process your photos for the sole purpose of providing the Service (storage, AI analysis, render generation, delivery).</p>
      <p>You represent that you have all necessary rights in the photos you upload, including consent of any property owner where required.</p>

      <h2>4. Acceptable use</h2>
      <ul>
        <li>You may not upload content that is illegal, infringing, defamatory, or contains identifiable persons without their consent.</li>
        <li>You may not attempt to bypass rate limits, reverse-engineer the service, or use it to train competing models.</li>
        <li>You must include the "Virtually staged photo" disclosure (or your custom equivalent if explicitly enabled) when publishing renders.</li>
      </ul>

      <h2>5. Credits and payments</h2>
      <ul>
        <li>The Service runs on prepaid credits sold in packs (currently $9 / $29 / $99 for 40 / 200 / 800 credits — enough for up to 10 / 50 / 200 complete photos).</li>
        <li>1 credit is consumed when a low-resolution preview is generated. The HD final render costs 3 additional credits, so a complete photo (preview + HD final) consumes 4 credits.</li>
        <li>Regenerating a preview costs 1 additional credit.</li>
        <li>If a render fails for technical reasons, the credits are refunded automatically.</li>
        <li>Credits are non-transferable, non-refundable, and have no cash value.</li>
        <li>New users receive 5 free welcome credits.</li>
      </ul>

      <h2>6. Refunds</h2>
      <p>Because credits unlock immediate AI processing, all sales are final. We will refund unused credits if you can demonstrate that the Service materially failed and our team could not resolve the issue. Contact <a href="mailto:support@stagify.app">support@stagify.app</a>.</p>

      <h2>7. Service availability</h2>
      <p>We aim for high availability but make no SLA. The Service is provided "as is" and "as available".</p>

      <h2>8. Limitation of liability</h2>
      <p>To the maximum extent permitted by law, Stagify's total liability for any claim is limited to the amount you paid in the 12 months preceding the claim. We are not liable for indirect, incidental, special, consequential, or punitive damages, or for any loss of business, profits, or data.</p>

      <h2>9. Indemnification</h2>
      <p>You agree to indemnify Stagify against claims arising from your misuse of the Service or your violation of these Terms, including claims by third parties depicted in your photos.</p>

      <h2>10. Termination</h2>
      <p>You can delete your account at any time from the <Link href="/app/account">Account page</Link>. We may suspend or terminate your account for breach of these Terms.</p>

      <h2>11. Governing law</h2>
      <p>These Terms are governed by the laws of the State of Delaware, USA, without regard to its conflict-of-law rules. Disputes are resolved in the courts of Delaware, except where consumer protection law in your jurisdiction provides otherwise.</p>

      <h2>12. Changes</h2>
      <p>We may update these Terms. Material changes will be notified by email at least 14 days in advance.</p>

      <h2>13. Contact</h2>
      <p>Stagify · support@stagify.app</p>
    </LegalShell>
  );
}

export function CookiePolicy() {
  return (
    <LegalShell title="Cookie Policy">
      <p>This page explains the cookies and similar technologies Stagify uses.</p>

      <h2>1. Strictly necessary</h2>
      <p>Used to deliver the Service. Cannot be disabled.</p>
      <ul>
        <li><strong>Clerk session cookies</strong> — keep you signed in.</li>
        <li><strong>CSRF token</strong> — protects against forged requests.</li>
        <li><strong>Local storage</strong> — stores your cookie preferences and UI state.</li>
      </ul>

      <h2>2. Analytics (optional, requires consent)</h2>
      <ul>
        <li><strong>PostHog</strong> — measures product usage (pages, signups, render starts) so we can improve. Stored on your device. We do not sell or share this data.</li>
      </ul>

      <h2>3. Third-party</h2>
      <ul>
        <li><strong>Stripe</strong> sets cookies on its checkout pages for fraud prevention.</li>
      </ul>

      <h2>4. Changing your choices</h2>
      <p>You can change your analytics consent any time by clearing the <code>stagify-analytics-consent</code> entry in your browser's local storage, or by contacting <a href="mailto:privacy@stagify.app">privacy@stagify.app</a>. We will surface a refreshed banner on your next visit.</p>
    </LegalShell>
  );
}
