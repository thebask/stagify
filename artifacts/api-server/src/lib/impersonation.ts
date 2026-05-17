import { createHmac, timingSafeEqual } from "crypto";
import type { Request } from "express";

const COOKIE_NAME = "stagify_impersonate";
const MAX_AGE_SECONDS = 8 * 3600;

function getSecret(): string {
  const s = process.env["SESSION_SECRET"];
  if (!s) throw new Error("SESSION_SECRET is required for impersonation");
  return s;
}

function sign(value: string): string {
  return createHmac("sha256", getSecret()).update(value).digest("base64url");
}

function secureFlag(): string {
  return process.env["NODE_ENV"] === "production" ? "; Secure" : "";
}

export function makeImpersonationCookie(userId: string): string {
  const sig = sign(userId);
  const val = `${encodeURIComponent(userId)}.${sig}`;
  return `${COOKIE_NAME}=${val}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${MAX_AGE_SECONDS}${secureFlag()}`;
}

export function clearImpersonationCookie(): string {
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureFlag()}`;
}

export function readImpersonatedUserId(req: Request): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    if (k !== COOKIE_NAME) continue;
    const v = part.slice(idx + 1).trim();
    const dot = v.lastIndexOf(".");
    if (dot < 0) return null;
    const userId = decodeURIComponent(v.slice(0, dot));
    const sig = v.slice(dot + 1);
    if (!userId || !sig) return null;
    try {
      const a = Buffer.from(sig);
      const b = Buffer.from(sign(userId));
      if (a.length !== b.length) return null;
      if (!timingSafeEqual(a, b)) return null;
      return userId;
    } catch {
      return null;
    }
  }
  return null;
}
