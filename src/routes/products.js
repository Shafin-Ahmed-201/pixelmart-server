// routes/products.js — public catalog + seller product management.
import { Router } from "express";
import * as c from "../controllers/productController.js";
import { verifyToken, verifySeller, verifyAdmin, attachUser } from "../middleware/auth.js";

const router = Router();

// Static paths must come before "/:id".
router.get("/", c.listProducts);
router.get("/admin", verifyToken, verifyAdmin, c.listAdmin); // all statuses (moderation)
router.get("/mine", verifyToken, c.listMine); // seller's own products (any status)
router.get("/featured", c.listFeatured);
router.get("/trending", c.listTrending);
router.get("/recent", c.listRecent);
router.get("/creators", c.listCreators);
// attachUser: public route that still knows who you are (owner/admin can view pending).
router.get("/:id", attachUser, c.getProduct);

router.post("/", verifyToken, verifySeller, c.createProduct); // only sellers (or admins) may publish
router.patch("/:id", verifyToken, c.updateProduct);
router.delete("/:id", verifyToken, c.deleteProduct);

export default router;
