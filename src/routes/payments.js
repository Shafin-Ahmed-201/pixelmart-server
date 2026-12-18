// routes/payments.js — Stripe checkout + verification (backend-verified).
import { Router } from "express";
import * as c from "../controllers/paymentController.js";
import { verifyToken, verifyBuyer, verifyAdmin } from "../middleware/auth.js";

const router = Router();

router.post("/create-checkout-session", verifyToken, verifyBuyer, c.createCheckoutSession);
router.post("/verify-session", verifyToken, verifyBuyer, c.verifySession);
router.get("/", verifyToken, verifyAdmin, c.listPayments); // admin audit list

export default router;
