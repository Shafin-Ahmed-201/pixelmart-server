// routes/sellerApplications.js
import { Router } from "express";
import * as c from "../controllers/sellerApplicationController.js";
import { verifyToken, verifyAdmin } from "../middleware/auth.js";

const router = Router();

router.post("/", verifyToken, c.apply); // buyer applies
router.get("/me", verifyToken, c.getMine);
router.get("/", verifyToken, verifyAdmin, c.listAll); // admin list
router.patch("/:id", verifyToken, verifyAdmin, c.decide); // approve / reject

export default router;
