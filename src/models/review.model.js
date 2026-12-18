// review.model.js — one review per buyer per product, enforced with a unique index (see db.js).
import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";

const reviews = () => getDb().collection("review");

export function toReviewDTO(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

export async function listByProduct(productId, page = 1, limit = 10) {
  const query = { productId };
  const pageSize = Math.min(Number(limit) || 10, 50);
  const currentPage = Math.max(Number(page) || 1, 1);
  const [items, totalCount] = await Promise.all([
    reviews().find(query).sort({ createdAt: -1 }).skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
    reviews().countDocuments(query),
  ]);
  return {
    reviews: items.map(toReviewDTO),
    totalCount,
    currentPage,
    totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
    pageSize,
  };
}

export function create(doc) {
  return reviews().insertOne(doc);
}

export function findByBuyerAndProduct(buyerId, productId) {
  return reviews().findOne({ buyerId, productId });
}

export function update(id, patch) {
  return reviews().updateOne({ _id: new ObjectId(id) }, { $set: patch });
}

export function remove(id) {
  return reviews().deleteOne({ _id: new ObjectId(id) });
}

export async function findById(id) {
  if (!ObjectId.isValid(id)) return null;
  const doc = await reviews().findOne({ _id: new ObjectId(id) });
  return doc ? { ...doc, id: String(doc._id) } : null;
}

// Recent reviews (joined with buyer name/photo by the controller) for the home page.
export function recent(limit = 4) {
  return reviews().find({}).sort({ createdAt: -1 }).limit(limit).toArray();
}
