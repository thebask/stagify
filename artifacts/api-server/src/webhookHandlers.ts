import { getStripeSync } from "./lib/stripeClient";
import { handleStripeCheckoutCompleted } from "./routes/credits";
import { logger } from "./lib/logger";
import Stripe from "stripe";

export class WebhookHandlers {
  static async processWebhook(payload: Buffer, signature: string): Promise<void> {
    if (!Buffer.isBuffer(payload)) {
      throw new Error("Webhook payload must be a Buffer");
    }
    if (!signature) {
      throw new Error("Missing stripe-signature header");
    }

    let event: Stripe.Event | null = null;
    try {
      const sync = await getStripeSync();
      const result = await sync.processWebhook(payload, signature);
      event = result?.event ?? null;
    } catch (err) {
      logger.error({ err: (err as Error).message }, "stripe webhook verification failed");
      throw new Error("Webhook signature verification failed");
    }

    if (!event) {
      throw new Error("Webhook event could not be verified");
    }

    if (event.type === "checkout.session.completed") {
      await handleStripeCheckoutCompleted(event.data.object, event.id);
    }
  }
}
