// order.model.js — orders are created as `pending` and only become `paid` after Stripe verification.
import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";

const orders = () => getDb().collection("order");

export function toOrderDTO(doc) {
  if (!doc) return null;
  // stripeSessionId stays server-side (used to look orders up during verification).
  const { _id, stripeSessionId, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

export async function findById(id) {
  if (!ObjectId.isValid(id)) return null;
  const doc = await orders().findOne({ _id: new ObjectId(id) });
  return doc ? { ...doc, id: String(doc._id) } : null;
}

export function create(doc) {
  return orders().insertOne(doc);
}

export async function findByStripeSession(sessionId) {
  const doc = await orders().findOne({ stripeSessionId: sessionId });
  return doc ? { ...doc, id: String(doc._id) } : null;
}

// Never let the client set `paid` directly — only this path changes status.
export function markPaid(id, extra = {}) {
  return orders().updateOne(
    { _id: new ObjectId(id), status: "pending" },
    { $set: { status: "paid", paidAt: new Date(), ...extra } }
  );
}

export async function listByBuyer(buyerId, page = 1, limit = 10) {
  const query = { buyerId };
  const pageSize = Math.min(Number(limit) || 10, 50);
  const currentPage = Math.max(Number(page) || 1, 1);
  const [items, totalCount] = await Promise.all([
    orders().find(query).sort({ createdAt: -1 }).skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
    orders().countDocuments(query),
  ]);
  return {
    orders: items.map(toOrderDTO),
    totalCount,
    currentPage,
    totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
    pageSize,
  };
}
