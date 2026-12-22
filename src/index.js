// src/index.js — Express app: CORS, JSON body, routes, SPA fallback, error handler.
import "dotenv/config";
import express from "express";
import cors from "cors";
import { connectDB } from "./config/db.js";

import homeRoutes from "./routes/home.js";
import productRoutes from "./routes/products.js";
import orderRoutes from "./routes/orders.js";
import paymentRoutes from "./routes/payments.js";
import reviewRoutes from "./routes/reviews.js";
import userRoutes from "./routes/users.js";
import couponRoutes from "./routes/coupons.js";
import sellerApplicationRoutes from "./routes/sellerApplications.js";
import dashboardRoutes from "./routes/dashboard.js";
import aiRoutes from "./routes/ai.js";

const app = express();
const PORT = process.env.PORT || 5000;

// CORS: allow the deployed Next.js client (plus localhost during development).
const localDevOrigin = "http://localhost:3000";

app.use(
  cors({
    origin: (origin, callback) => {
      // CLIENT_URL may hold several origins separated by commas, e.g.
      // CLIENT_URL="https://my-app.vercel.app"
      const configured = (process.env.CLIENT_URL || "")
        .split(",")
        .map((url) => url.trim())
        .filter(Boolean);
      const allowed = [...configured, localDevOrigin];
      // No origin = server-to-server or curl — allow it.
      if (!origin || allowed.includes(origin)) return callback(null, true);
      callback(new Error("Not allowed by CORS"));
    },
    credentials: true, // Better Auth sessions travel in cookies
    // The browser preflights any request carrying these headers — they must
    // be explicitly allowed or the request never reaches Express.
    allowedHeaders: ["Authorization", "Content-Type"],
  })
);

app.use(express.json({ limit: "2mb" }));

// Health check for deployments.
app.get("/api/health", (req, res) => res.json({ ok: true }));

app.use("/api/home", homeRoutes);
app.use("/api/products", productRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/users", userRoutes);
app.use("/api/coupons", couponRoutes);
app.use("/api/seller-applications", sellerApplicationRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/ai", aiRoutes);

// Unknown API routes → JSON 404 (instead of HTML, which would confuse fetch calls).
app.use("/api", (req, res) => res.status(404).json({ message: "API route not found" }));

// Central error handler — keeps one place for consistent { message } responses.
// In production the raw message is hidden so stack traces / internals never leak.
app.use((err, req, res, next) => {
  console.error(err);
  const isProduction = process.env.NODE_ENV === "production";
  res.status(err.status || 500).json({
    message: isProduction ? "Server error" : err.message || "Server error",
  });
});

connectDB()
  .then(() => {
    app.listen(PORT, () => console.log(`PixelMart API running on http://localhost:${PORT}`));
  })
  .catch((err) => {
    console.error("Failed to connect to MongoDB:", err.message);
    process.exit(1);
  });
