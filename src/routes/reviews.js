// routes/reviews.js
import { Router } from "express";
import * as c from "../controllers/reviewController.js";
import { verifyToken, verifyAdmin, verifySeller } from "../middleware/auth.js";

const router = Router();

router.get("/product/:productId", c.listByProduct); // public
router.get("/mine", verifyToken, c.listMine); // own reviews (buyer dashboard)
router.get("/seller", verifyToken, verifySeller, c.listSeller); // reviews on my products
router.get("/", verifyToken, verifyAdmin, c.listAll); // admin moderation list
router.post("/", verifyToken, c.createReview);
router.patch("/:id", verifyToken, c.updateReview);
router.delete("/:id", verifyToken, c.deleteReview);

export default router;
