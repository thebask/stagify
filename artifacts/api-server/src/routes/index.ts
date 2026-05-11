import { Router, type IRouter } from "express";
import healthRouter from "./health";
import storageRouter from "./storage";
import jobsRouter from "./jobs";
import creditsRouter from "./credits";
import accountRouter from "./account";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();

router.use(healthRouter);
router.use(storageRouter);
router.use(requireAuth, creditsRouter);
router.use(requireAuth, accountRouter);
router.use(requireAuth, jobsRouter);

export default router;
