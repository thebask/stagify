import { Router, type IRouter } from "express";
import healthRouter from "./health";
import storageRouter from "./storage";
import jobsRouter from "./jobs";
import creditsRouter from "./credits";
import accountRouter from "./account";
import adminRouter from "./admin";
import { requireAuth } from "../middlewares/requireAuth";
import { requireAdmin } from "../middlewares/requireAdmin";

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
router.use(requireAuth, jobsRouter);

export default router;
