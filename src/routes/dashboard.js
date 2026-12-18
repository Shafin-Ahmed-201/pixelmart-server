// routes/dashboard.js — aggregation-based stats per role.
import { Router } from "express";
import * as c from "../controllers/dashboardController.js";
import { verifyToken, verifyAdmin, verifySeller } from "../middleware/auth.js";

const router = Router();

router.get("/buyer", verifyToken, c.buyerStats);
router.get("/seller", verifyToken, verifySeller, c.sellerStats);
router.get("/admin", verifyToken, verifyAdmin, c.adminStats);

export default router;
