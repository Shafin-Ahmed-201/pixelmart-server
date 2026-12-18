// routes/orders.js
import { Router } from "express";
import * as c from "../controllers/orderController.js";
import { verifyToken, verifyAdmin, verifySeller } from "../middleware/auth.js";

const router = Router();

router.get("/me", verifyToken, c.listMine);
router.get("/seller", verifyToken, verifySeller, c.listSellerOrders);
router.get("/", verifyToken, verifyAdmin, c.listAll);
// No manual "mark as paid" — Stripe verification is the only way (see controller).
router.patch("/:id", verifyToken, verifyAdmin, c.updateOrder);
router.get("/:id", verifyToken, c.getOrder);

export default router;
