// Resend transactional emails (Replit Resend integration).
import { Resend } from "resend";
import { logger } from "./logger";

let cached: { client: Resend; fromEmail: string } | null = null;
let cachedAt = 0;
const CACHE_MS = 60_000;

async function getClient(): Promise<{ client: Resend; fromEmail: string } | null> {
  if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
  try {
    const hostname = process.env["REPLIT_CONNECTORS_HOSTNAME"];
    const xReplitToken = process.env["REPL_IDENTITY"]
      ? "repl " + process.env["REPL_IDENTITY"]
      : process.env["WEB_REPL_RENEWAL"]
        ? "depl " + process.env["WEB_REPL_RENEWAL"]
        : null;
    if (!hostname || !xReplitToken) return null;
    const res = await fetch(
      `https://${hostname}/api/v2/connection?include_secrets=true&connector_names=resend`,
      { headers: { Accept: "application/json", "X-Replit-Token": xReplitToken } },
    );
    const data = (await res.json()) as { items?: Array<{ settings?: { api_key?: string; from_email?: string } }> };
    const settings = data.items?.[0]?.settings;
    if (!settings?.api_key || !settings.from_email) return null;
    cached = { client: new Resend(settings.api_key), fromEmail: settings.from_email };
    cachedAt = Date.now();
    return cached;
  } catch (err) {
    logger.warn({ err }, "Resend client init failed");
    return null;
  }
}

interface SendArgs {
  to: string;
  subject: string;
  html: string;
}

async function send({ to, subject, html }: SendArgs): Promise<void> {
  const c = await getClient();
  if (!c) {
    logger.warn({ to, subject }, "Email skipped: Resend not configured");
    return;
  }
  try {
    const result = await c.client.emails.send({ from: c.fromEmail, to, subject, html });
    if (result?.error) {
      logger.warn({ err: result.error, to, subject }, "Email rejected by Resend");
      return;
    }
    logger.info({ to, subject }, "Email sent");
  } catch (err) {
    logger.warn({ err, to, subject }, "Email send failed");
  }
}

function shell(title: string, body: string, cta?: { url: string; label: string }): string {
  return `<!doctype html><html><body style="margin:0;background:#faf8f3;font-family:'Helvetica Neue',Arial,sans-serif;color:#1a1f1f">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#faf8f3;padding:32px 16px">
<tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.06)">
<tr><td style="padding:32px 32px 16px"><div style="font-family:Georgia,serif;font-size:28px;color:#5a5e3d">Stagify</div></td></tr>
<tr><td style="padding:8px 32px 32px">
<h1 style="font-family:Georgia,serif;font-size:24px;color:#1a1f1f;margin:0 0 16px">${title}</h1>
${body}
${cta ? `<p style="margin:24px 0 0"><a href="${cta.url}" style="display:inline-block;background:#5a5e3d;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:500">${cta.label}</a></p>` : ""}
</td></tr>
<tr><td style="padding:24px 32px;border-top:1px solid #eee;color:#888;font-size:12px">
You received this email because you have a Stagify account. Stagify — AI virtual home staging for U.S. real estate.
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}

export async function sendJobReadyEmail(args: {
  to: string;
  jobName: string;
  photoCount: number;
  jobUrl: string;
  kind: "previews" | "finals";
}): Promise<void> {
  const isPreviews = args.kind === "previews";
  const title = isPreviews
    ? `Your previews are ready · ${args.jobName}`
    : `Your high-res renders are ready · ${args.jobName}`;
  const body = isPreviews
    ? `<p>We've finished generating ${args.photoCount} staged preview${args.photoCount === 1 ? "" : "s"} for <strong>${escapeHtml(args.jobName)}</strong>.</p>
       <p>Open the project to review them and approve the ones you like — then we'll generate the final high-resolution versions.</p>`
    : `<p>The high-resolution staged photos for <strong>${escapeHtml(args.jobName)}</strong> are ready to download.</p>
       <p>Each final includes the "Virtually staged photo" disclosure so you can use them in your MLS listing right away.</p>`;
  await send({
    to: args.to,
    subject: title,
    html: shell(title, body, { url: args.jobUrl, label: "Open project" }),
  });
}

export async function sendCreditPurchaseEmail(args: {
  to: string;
  credits: number;
  packLabel: string;
  newBalance: number;
  appUrl: string;
}): Promise<void> {
  const title = `Receipt — ${args.credits} credits added`;
  const body = `<p>Thanks for your purchase! We've added <strong>${args.credits} credits</strong> to your Stagify account (${escapeHtml(args.packLabel)} pack).</p>
   <p>New balance: <strong>${args.newBalance} credits</strong>.</p>
   <p style="color:#666;font-size:13px">Your itemized invoice from Stripe will arrive separately.</p>`;
  await send({
    to: args.to,
    subject: title,
    html: shell(title, body, { url: args.appUrl, label: "Go to your projects" }),
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
