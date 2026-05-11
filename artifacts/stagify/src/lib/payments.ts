export const paymentsEnabled =
  (import.meta.env.VITE_PAYMENTS_ENABLED ?? "false").toLowerCase() === "true";

export const betaContactEmail =
  (import.meta.env.VITE_BETA_CONTACT_EMAIL as string | undefined) ?? "";
