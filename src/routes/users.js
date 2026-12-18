// routes/users.js — profile, wishlist and admin user management.
import { Router } from "express";
import * as c from "../controllers/userController.js";
import { verifyToken, verifyAdmin } from "../middleware/auth.js";

const router = Router();

router.get("/me", verifyToken, c.getMe);
router.patch("/me", verifyToken, c.updateMe);
router.get("/me/wishlist", verifyToken, c.getWishlist);
router.post("/me/wishlist/:productId", verifyToken, c.addWishlist);
router.delete("/me/wishlist/:productId", verifyToken, c.removeWishlist);

router.get("/", verifyToken, verifyAdmin, c.listUsers);
router.patch("/:id", verifyToken, verifyAdmin, c.updateUser);
router.delete("/:id", verifyToken, verifyAdmin, c.deleteUser);

export default router;
