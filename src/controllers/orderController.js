// orderController.js — buyers see their purchases, sellers see sales, admins see everything.
import { ObjectId } from "mongodb";
import * as orderModel from "../models/order.model.js";
import { getDb } from "../config/db.js";

// GET /api/orders/me — the logged-in buyer's order history (paginated).
export async function listMine(req, res, next) {
  try {
    const { page, limit } = req.query;
    const result = await orderModel.listByBuyer(req.user.id, page, limit);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

// GET /api/orders/seller — orders that contain at least one of my products,
// plus aggregated earnings (90% of each item's line total).
export async function listSellerOrders(req, res, next) {
  try {
    const { page = 1, limit = 10 } = req.query;
    const pageSize = Math.min(Number(limit) || 10, 50);
    const currentPage = Math.max(Number(page) || 1, 1);

    const match = { status: "paid", "items.sellerId": req.user.id };
    const [items, totalCount, totals] = await Promise.all([
      getDb().collection("order").find(match).sort({ createdAt: -1 })
        .skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
      getDb().collection("order").countDocuments(match),
      // Aggregation: only my items count toward my earnings (10% platform commission).
      getDb().collection("order").aggregate([
        { $match: match },
        { $unwind: "$items" },
        { $match: { "items.sellerId": req.user.id } },
        { $group: { _id: null, gross: { $sum: "$items.lineTotal" }, orders: { $sum: 1 } } },
      ]).toArray(),
    ]);

    const gross = totals[0]?.gross || 0;
    res.json({
      orders: items.map(orderModel.toOrderDTO),
      totalCount,
      currentPage,
      totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
      pageSize,
      earnings: {
        gross: Math.round(gross * 100) / 100,
        commission: Math.round(gross * 10) / 100, // 10% platform cut
        net: Math.round(gross * 90) / 100, // 90% seller earnings
      },
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/orders — admin list with ?status= filter (same pagination shape).
export async function listAll(req, res, next) {
  try {
    const { status, page = 1, limit = 10 } = req.query;
    const query = status ? { status } : {};
    const pageSize = Math.min(Number(limit) || 10, 50);
    const currentPage = Math.max(Number(page) || 1, 1);

    const [items, totalCount] = await Promise.all([
      getDb().collection("order").find(query).sort({ createdAt: -1 })
        .skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
      getDb().collection("order").countDocuments(query),
    ]);
    res.json({
      orders: items.map(orderModel.toOrderDTO),
      totalCount,
      currentPage,
      totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
      pageSize,
    });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/orders/:id — deliberate no-op for status:
// admins must NEVER manually mark an unverified order as paid (only Stripe verification can).
export async function updateOrder(req, res, next) {
  return res.status(400).json({
    message: "Order status cannot be changed manually — payments are verified by Stripe only",
  });
}

// GET /api/orders/:id — the buyer who owns it, or an admin.
export async function getOrder(req, res, next) {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ message: "Invalid order id" });
    const order = await orderModel.findById(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found" });
    if (order.buyerId !== req.user.id && req.user.role !== "admin") {
      return res.status(403).json({ message: "Not your order" });
    }
    res.json({ order: orderModel.toOrderDTO(order) });
  } catch (err) {
    next(err);
  }
}
