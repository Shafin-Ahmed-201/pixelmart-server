// routes/ai.js — AI product recommendations.
import { Router } from "express";
import * as c from "../controllers/aiController.js";

const router = Router();

router.post("/recommend", c.recommend);

export default router;
