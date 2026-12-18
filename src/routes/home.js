// routes/home.js — everything the home page needs in one request.
import { Router } from "express";
import * as c from "../controllers/homeController.js";

const router = Router();

router.get("/", c.homeData);

export default router;
