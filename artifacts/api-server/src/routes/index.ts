import { Router, type IRouter } from "express";
import healthRouter from "./health";
import storageRouter from "./storage";
import jobsRouter from "./jobs";
import creditsRouter from "./credits";
import accountRouter from "./account";
import adminRouter from "./admin";
import adminExamplesRouter from "./adminExamples";
import adminHomepageRouter from "./adminHomepage";
import adminShareProjectRouter from "./adminShareProject";
import homepageRouter from "./homepage";
import { requireAuth } from "../middlewares/requireAuth";
import { requireAdmin } from "../middlewares/requireAdmin";
import { userActionRateLimit } from "../middlewares/rateLimit";

const router: IRouter = Router();

router.use(healthRouter);
router.use(storageRouter);
// Public landing-page data + image streaming for assigned homepage slots.
// Mounted unauthenticated on purpose — the landing page is public.
router.use(homepageRouter);
router.use(requireAuth, creditsRouter);
router.use(requireAuth, accountRouter);
// Scope admin gate to /admin/* only — previously requireAdmin ran on every
// /api request, which also forced clerkClient.users.getUser() on every call.
// Under load Clerk rate-limited those lookups, requireAuth fell back to
// `email=null`, and requireAdmin then 403'd the admin user too.
router.use("/admin", requireAuth, requireAdmin, adminRouter);
router.use("/admin", requireAuth, requireAdmin, adminExamplesRouter);
router.use("/admin", requireAuth, requireAdmin, adminHomepageRouter);
router.use("/admin", requireAuth, requireAdmin, adminShareProjectRouter);
// Apply a per-user rate limit specifically to the improve-notes endpoint.
// This endpoint is free (no credit charge) but triggers a real multimodal
// LLM call on every request, making it a target for unbounded AI abuse.
// 10 calls per user per minute is generous for legitimate use (the action
// is manual and UI-initiated) but prevents scripted pumping.
router.post(
  "/photos/:id/improve-notes",
  requireAuth,
  userActionRateLimit(10, 60_000),
);
router.use(requireAuth, jobsRouter);

export default router;
