import type { Request, Response, NextFunction } from "express";

function getAdminEmails(): Set<string> {
  const raw = process.env["ADMIN_EMAILS"] ?? "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0),
  );
}

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return getAdminEmails().has(email.trim().toLowerCase());
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!(req.isAdmin === true) && !isAdminEmail(req.userEmail)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  next();
}
