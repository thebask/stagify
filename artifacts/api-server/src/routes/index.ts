import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import healthRouter from "./health";
import storageRouter from "./storage";
import jobsRouter from "./jobs";
import creditsRouter from "./credits";
import accountRouter from "./account";
import adminRouter from "./admin";
import { requireAuth } from "../middlewares/requireAuth";
import { requireAdmin } from "../middlewares/requireAdmin";
import { generationRateLimit } from "../middlewares/rateLimit";

// Patterns are matched against req.path inside the /api router, so they must
// NOT include the /api prefix. IDs are numeric (Postgres serial).
const GENERATION_PATTERNS: RegExp[] = [
  /^\/jobs\/\d+\/generate-previews$/,
  /^\/jobs\/\d+\/generate-finals$/,
  /^\/jobs\/\d+\/retry$/,
  /^\/photos\/\d+\/generate-preview$/,
  /^\/photos\/\d+\/generate-final$/,
  /^\/photos\/\d+\/regenerate-preview$/,
];

// Selectively apply the rate limit only to AI-generation routes.
function maybeRateLimit(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== "POST") {
    next();
    return;
  }
  const path = req.path;
  if (GENERATION_PATTERNS.some((re) => re.test(path))) {
    void generationRateLimit(req, res, next);
    return;
  }
  next();
}

const router: IRouter = Router();

router.use(healthRouter);
router.use(storageRouter);
router.use(requireAuth, creditsRouter);
router.use(requireAuth, accountRouter);
// Scope admin gate to /admin/* only — previously requireAdmin ran on every
// /api request, which also forced clerkClient.users.getUser() on every call.
// Under load Clerk rate-limited those lookups, requireAuth fell back to
// `email=null`, and requireAdmin then 403'd the admin user too.
router.use("/admin", requireAuth, requireAdmin, adminRouter);
router.use(requireAuth, maybeRateLimit, jobsRouter);

export default router;
