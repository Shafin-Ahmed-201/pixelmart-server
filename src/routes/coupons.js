// routes/coupons.js — admin CRUD + checkout validation.
import { Router } from "express";
import * as c from "../controllers/couponController.js";
import { verifyToken, verifyAdmin } from "../middleware/auth.js";

const router = Router();

// /validate must be defined before "/:code" style routes (there are none here, but stay safe).
router.post("/validate", verifyToken, c.validateCoupon);
router.get("/", verifyToken, verifyAdmin, c.listCoupons);
router.post("/", verifyToken, verifyAdmin, c.createCoupon);
router.patch("/:code", verifyToken, verifyAdmin, c.updateCoupon);
router.delete("/:code", verifyToken, verifyAdmin, c.deleteCoupon);

export default router;
