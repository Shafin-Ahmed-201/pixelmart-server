// paymentController.js — Stripe Checkout creation + backend-side verification.
// Golden rule: prices/discounts are always looked up in MongoDB, never trusted from the client,
// and an order only becomes `paid` after Stripe itself confirms the session.
import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";
import { stripe } from "../config/stripe.js";
import * as productModel from "../models/product.model.js";
import * as orderModel from "../models/order.model.js";
import * as paymentModel from "../models/payment.model.js";
import { checkCoupon } from "./couponController.js";

const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:3000";

// Price a buyer actually pays for a product (applies the product's own discount).
function lineUnitPrice(product) {
  const discountPercent = Number(product.discountPercent) || 0;
  return Math.round(product.price * (1 - discountPercent / 100) * 100) / 100;
}

// POST /api/payments/create-checkout-session — protected (verifyToken + verifyBuyer).
export async function createCheckoutSession(req, res, next) {
  try {
    const { items, couponCode } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: "items are required" });
    }
    if (items.length > 100) return res.status(400).json({ message: "Too many items in one order" });

    // Merge duplicate ids so a product can't be purchased twice in one session.
    // Quantity is clamped to a sane range — the client never controls the price anyway.
    const quantities = {};
    for (const item of items) {
      if (!item?.productId || typeof item.productId !== "string") {
        return res.status(400).json({ message: "Each item needs a productId" });
      }
      const quantity = Math.min(Math.max(Math.trunc(Number(item.quantity)) || 1, 1), 10);
      quantities[item.productId] = (quantities[item.productId] || 0) + quantity;
    }
    const productIds = Object.keys(quantities);

    const objectIds = productIds.map((id) => (ObjectId.isValid(id) ? new ObjectId(id) : null)).filter(Boolean);
    // Only approved products can be bought — this also validates ids come from our catalog.
    const products = await getDb()
      .collection("product")
      .find({ _id: { $in: objectIds }, status: "approved" })
      .toArray();
    if (products.length !== productIds.length) {
      return res.status(400).json({ message: "One or more products are unavailable" });
    }

    // --- Server-side price calculation (never trust client prices) ---
    const lines = products.map((p) => {
      const unitPrice = lineUnitPrice(p);
      const quantity = quantities[String(p._id)];
      return {
        productId: String(p._id),
        name: p.name,
        sellerId: p.sellerId,
        unitPrice,
        quantity,
        lineTotal: Math.round(unitPrice * quantity * 100) / 100,
      };
    });
    const subtotal = Math.round(lines.reduce((sum, l) => sum + l.lineTotal, 0) * 100) / 100;

    // --- Coupon re-validation on the backend (same rules as /api/coupons/validate) ---
    let couponResult = { valid: false, discount: 0 };
    if (couponCode) {
      couponResult = await checkCoupon(couponCode, subtotal, req.user.id);
      if (!couponResult.valid) return res.status(400).json({ message: couponResult.message });
    }
    const discount = couponResult.valid ? couponResult.discount : 0;
    const finalAmount = Math.round((subtotal - discount) * 100) / 100;
    // Stripe refuses charges under $0.50, so reject such orders early with a clear message.
    if (finalAmount < 0.5) {
      return res.status(400).json({ message: "Order total must be at least $0.50 after discounts" });
    }

    // 1) Save the pending order first so the Stripe session can reference it.
    const orderDoc = {
      buyerId: req.user.id,
      buyerName: req.user.name,
      items: lines,
      subtotal,
      couponCode: couponResult.valid ? couponResult.coupon.code : null,
      discount,
      finalAmount,
      currency: "usd",
      status: "pending", // becomes "paid" only in verify-session
      paymentStatus: "pending",
      stripeSessionId: null,
      transactionId: null,
      paymentGateway: null,
      createdAt: new Date(),
      paidAt: null,
    };
    const insertResult = await orderModel.create(orderDoc);
    const orderId = String(insertResult.insertedId);

    // 2) Create the Stripe Checkout Session (amounts are recomputed in minor units).
    // For coupons we create a short-lived Stripe coupon so Stripe applies the same
    // discount we computed above; it can be redeemed once and expires within the hour.
    let stripeCouponId = null;
    if (couponResult.valid) {
      const c = couponResult.coupon;
      const stripeCoupon = await stripe.coupons.create(
        c.discountType === "percentage"
          ? { percent_off: c.discountValue, duration: "once", max_redemptions: 1, redeem_by: Math.floor(Date.now() / 1000) + 3600 }
          : { amount_off: Math.round(c.discountValue * 100), currency: orderDoc.currency, duration: "once", max_redemptions: 1, redeem_by: Math.floor(Date.now() / 1000) + 3600 }
      );
      stripeCouponId = stripeCoupon.id;
    }

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: lines.map((l) => ({
        quantity: l.quantity,
        price_data: {
          currency: orderDoc.currency,
          unit_amount: Math.round(l.unitPrice * 100),
          product_data: { name: l.name },
        },
      })),
      ...(stripeCouponId ? { discounts: [{ coupon: stripeCouponId }] } : {}),
      success_url: `${CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${CLIENT_URL}/payment/cancelled`,
      metadata: { orderId },
    });

    // 3) Link the order to the Stripe session.
    await getDb()
      .collection("order")
      .updateOne({ _id: insertResult.insertedId }, { $set: { stripeSessionId: session.id } });

    res.json({ url: session.url, sessionId: session.id, orderId });
  } catch (err) {
    next(err);
  }
}

// GET /api/payments — admin audit list of verified payments (paginated).
export async function listPayments(req, res, next) {
  try {
    const { page = 1, limit = 10 } = req.query;
    const pageSize = Math.min(Number(limit) || 10, 50);
    const currentPage = Math.max(Number(page) || 1, 1);
    const db = getDb();

    const [items, totalCount, totals] = await Promise.all([
      db.collection("payment").find({}).sort({ createdAt: -1 })
        .skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
      db.collection("payment").countDocuments({}),
      db.collection("payment").aggregate([
        { $group: { _id: null, amount: { $sum: "$amount" }, commission: { $sum: "$commission" }, sellerEarnings: { $sum: "$sellerEarnings" } } },
      ]).toArray(),
    ]);

    res.json({
      payments: items.map((p) => ({ ...p, id: String(p._id) })),
      totalCount,
      currentPage,
      totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
      pageSize,
      totals: totals[0] || { amount: 0, commission: 0, sellerEarnings: 0 },
    });
  } catch (err) {
    next(err);
  }
}

// POST /api/payments/verify-session — protected (verifyToken + verifyBuyer).
export async function verifySession(req, res, next) {
  try {
    const { sessionId } = req.body;
    if (!sessionId) return res.status(400).json({ message: "sessionId is required" });

    const order = await orderModel.findByStripeSession(sessionId);
    if (!order) return res.status(404).json({ message: "Order not found" });
    // Only the buyer of this order may verify it.
    if (order.buyerId !== req.user.id && req.user.role !== "admin") {
      return res.status(403).json({ message: "This order belongs to another user" });
    }
    // Idempotent: already verified (e.g. double click on the success page).
    if (order.status === "paid") {
      return res.json({ order: orderModel.toOrderDTO(order), alreadyPaid: true });
    }

    // Ask Stripe directly — we never trust anything the browser sends.
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.payment_status !== "paid") {
      return res.status(402).json({ message: "Payment not verified by Stripe" });
    }

    // Only the first verify call wins (markPaid matches status "pending"), so side effects run once.
    const updateResult = await orderModel.markPaid(order.id, {
      paymentStatus: "paid",
      transactionId: typeof session.payment_intent === "string" ? session.payment_intent : session.id,
      paymentGateway: "stripe",
      validatedAt: new Date(),
    });
    if (updateResult.modifiedCount === 0) {
      const fresh = await orderModel.findById(order.id);
      return res.json({ order: orderModel.toOrderDTO(fresh), alreadyPaid: true });
    }

    // a) Coupon usage is recorded (usedCount + usedBy) only after real payment.
    if (order.couponCode) {
      const { getCoupons, saveCoupons } = await import("../models/coupon.model.js");
      const coupons = await getCoupons();
      const coupon = coupons.find((c) => c.code === order.couponCode);
      if (coupon && !(coupon.usedBy || []).includes(order.buyerId)) {
        coupon.usedCount = (coupon.usedCount || 0) + 1;
        coupon.usedBy = [...(coupon.usedBy || []), order.buyerId];
        await saveCoupons(coupons);
      }
    }
    // b) Every purchased product gets its totalSales bumped (powers trending/best_selling).
    for (const item of order.items) {
      await productModel.incrementSales(item.productId, item.quantity);
    }

    // c) Payment audit record with the 10% / 90% money split.
    const { sellerEarnings, commission } = paymentModel.splitAmount(order.finalAmount);
    await paymentModel.create({
      orderId: order.id,
      buyerId: order.buyerId,
      stripeSessionId: sessionId,
      transactionId: typeof session.payment_intent === "string" ? session.payment_intent : session.id,
      amount: order.finalAmount,
      currency: order.currency,
      commission,
      sellerEarnings,
      paymentGateway: "stripe",
      validatedAt: new Date(),
      createdAt: new Date(),
    });

    const fresh = await orderModel.findById(order.id);
    res.json({ order: orderModel.toOrderDTO(fresh) });
  } catch (err) {
    next(err);
  }
}
