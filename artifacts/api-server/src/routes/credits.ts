import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { db, users } from "@workspace/db";
import { getUncachableStripeClient } from "../lib/stripeClient";
import { addCredits } from "../lib/credits";
import { sendCreditPurchaseEmail } from "../lib/email";
import { clerkClient } from "@clerk/express";
import { isAdminEmail } from "../middlewares/requireAdmin";

const router: IRouter = Router();

// 1 complete photo = 1 preview (1 cr) + 1 HD final (3 cr) = 4 credits.
// Pack credit totals are sized so each pack still covers the headline
// number of complete photos (10/50/200) at $9/$29/$99.
export const CREDIT_PACKS = [
  { id: "starter", credits: 40, photos: 10, priceCents: 900, label: "Starter" },
  { id: "pro", credits: 200, photos: 50, priceCents: 2900, label: "Pro" },
  { id: "studio", credits: 800, photos: 200, priceCents: 9900, label: "Studio" },
] as const;

router.get("/credits/me", async (req: Request, res: Response) => {
  const userId = req.userId!;
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  res.json({
    credits: u?.credits ?? 0,
    signupBonusGranted: u?.signupBonusGranted ?? false,
    isAdmin: req.isAdmin === true || isAdminEmail(req.userEmail),
    impersonating: req.impersonating ?? null,
  });
});

router.get("/credits/packs", async (_req: Request, res: Response) => {
  res.json(
    CREDIT_PACKS.map((p) => ({
      id: p.id,
      credits: p.credits,
      priceCents: p.priceCents,
      currency: "usd",
      label: p.label,
    })),
  );
});

router.post("/credits/checkout", async (req: Request, res: Response) => {
  const userId = req.userId!;
  const email = req.userEmail ?? undefined;
  const packId = String(req.body?.packId ?? "");
  const pack = CREDIT_PACKS.find((p) => p.id === packId);
  if (!pack) {
    res.status(400).json({ error: "Invalid pack" });
    return;
  }
  const stripe = await getUncachableStripeClient();

  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  let customerId = u?.stripeCustomerId ?? undefined;
  if (!customerId) {
    const customer = await stripe.customers.create({
      email,
      metadata: { userId },
    });
    customerId = customer.id;
    await db
      .update(users)
      .set({ stripeCustomerId: customerId, updatedAt: new Date() })
      .where(eq(users.id, userId));
  }

  const proto =
    (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0] ||
    req.protocol ||
    "https";
  const host = req.get("host");
  const base = `${proto}://${host}`;
  const appBase = "/stagify";

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer: customerId,
    line_items: [
      {
        price_data: {
          currency: "usd",
          unit_amount: pack.priceCents,
          product_data: {
            name: `Stagify — ${pack.label} Pack`,
            description: `${pack.credits} credits — up to ${pack.photos} complete photos`,
          },
        },
        quantity: 1,
      },
    ],
    metadata: { userId, packId: pack.id, credits: String(pack.credits) },
    payment_intent_data: {
      metadata: { userId, packId: pack.id, credits: String(pack.credits) },
    },
    success_url: `${base}${appBase}/app?checkout=success`,
    cancel_url: `${base}${appBase}/app?checkout=cancel`,
    consent_collection: { terms_of_service: "required" },
    custom_text: {
      terms_of_service_acceptance: {
        message: `By purchasing, you agree to the [Stagify Terms of Service](${base}${appBase}/terms) and acknowledge the [Privacy Policy](${base}${appBase}/privacy).`,
      },
    },
  });

  res.json({ url: session.url });
});

export async function handleStripeCheckoutCompleted(session: any, eventId?: string) {
  const userId = session?.metadata?.userId as string | undefined;
  const credits = Number(session?.metadata?.credits ?? 0);
  const packId = session?.metadata?.packId as string | undefined;
  const sessionId = session?.id as string | undefined;
  if (!userId || !credits || credits <= 0 || !sessionId) return;
  if (session?.payment_status && session.payment_status !== "paid") return;
  const wasNew = await addCredits(
    userId,
    credits,
    `purchase:${packId ?? "unknown"}${eventId ? `:${eventId}` : ""}`,
    sessionId,
  );
  if (wasNew) {
    try {
      const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      let email: string | null = u?.email ?? null;
      if (!email) {
        try {
          const cu = await clerkClient.users.getUser(userId);
          email = cu.primaryEmailAddress?.emailAddress ?? null;
        } catch {
          // ignore
        }
      }
      const pack = CREDIT_PACKS.find((p) => p.id === packId);
      if (email) {
        await sendCreditPurchaseEmail({
          to: email,
          credits,
          packLabel: pack?.label ?? "credit",
          newBalance: u?.credits ?? credits,
          appUrl: process.env["APP_PUBLIC_URL"] ?? "https://stagify.app/stagify/app",
        });
      }
    } catch {
      // best-effort
    }
  }
}

export default router;
