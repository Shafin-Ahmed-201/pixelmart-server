// product.model.js — digital products. status: pending | approved | rejected | suspended.
import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";
import { toSearchPattern } from "../utils/sanitize.js";

const products = () => getDb().collection("product");

// Everything except the heavy/unused fields: `description`, `tags` and
// `previewUrl` are only needed on the product detail page, and `fileKey` is an
// internal storage identifier the frontend never reads.
export const LIST_PROJECTION = {
  name: 1,
  price: 1,
  discountPercent: 1,
  category: 1,
  fileType: 1,
  thumbnail: 1,
  sellerId: 1,
  status: 1,
  rejectionReason: 1,
  totalSales: 1,
  averageRating: 1,
  reviewCount: 1,
  featured: 1,
  createdAt: 1,
  updatedAt: 1,
};

export function toProductDTO(doc) {
  if (!doc) return null;
  const { _id, fileKey, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

export async function findById(id) {
  if (!ObjectId.isValid(id)) return null;
  const doc = await products().findOne({ _id: new ObjectId(id) });
  // Keep _id (used by some controllers) but also expose the string id.
  return doc ? { ...doc, id: String(doc._id) } : null;
}

// Approved-only filter used by every public product query.
export const approved = () => ({ status: "approved" });

// Public listing: search + filters + sorting + pagination in one place.
export async function searchApproved({ search, category, minPrice, maxPrice, rating, fileType, sort, page = 1, limit = 12 }) {
  const query = approved();
  const term = toSearchPattern(search);
  if (term) {
    // Regex match across name, description and tags (escaped user input).
    query.$or = [
      { name: { $regex: term, $options: "i" } },
      { description: { $regex: term, $options: "i" } },
      { tags: { $regex: term, $options: "i" } },
    ];
  }
  if (category) query.category = String(category);
  if (fileType) query.fileType = String(fileType);

  const min = Number(minPrice);
  const max = Number(maxPrice);
  if (Number.isFinite(min) || Number.isFinite(max)) {
    query.price = {};
    if (Number.isFinite(min)) query.price.$gte = min;
    if (Number.isFinite(max)) query.price.$lte = max;
  }
  const minRating = Number(rating);
  if (Number.isFinite(minRating)) query.averageRating = { $gte: minRating };

  const sortMap = {
    price_asc: { price: 1 },
    price_desc: { price: -1 },
    newest: { createdAt: -1 },
    best_selling: { totalSales: -1 },
  };

  const pageSize = Math.min(Number(limit) || 12, 48);
  const currentPage = Math.max(Number(page) || 1, 1);

  const [items, totalCount] = await Promise.all([
    products()
      .find(query, { projection: LIST_PROJECTION })
      .sort(sortMap[sort] || { createdAt: -1 })
      .skip((currentPage - 1) * pageSize)
      .limit(pageSize)
      .toArray(),
    products().countDocuments(query),
  ]);

  return {
    products: items.map(toProductDTO),
    totalCount,
    currentPage,
    totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
    pageSize,
  };
}

export function create(doc) {
  return products().insertOne(doc);
}

export function update(id, patch) {
  return products().updateOne({ _id: new ObjectId(id) }, { $set: patch });
}

export function remove(id) {
  return products().deleteOne({ _id: new ObjectId(id) });
}

// Called after a successful Stripe payment.
export function incrementSales(id, qty = 1) {
  return products().updateOne({ _id: new ObjectId(id) }, { $inc: { totalSales: qty } });
}

// Recompute averageRating / reviewCount from the review collection.
export async function recomputeRating(productId) {
  const agg = await getDb()
    .collection("review")
    .aggregate([
      { $match: { productId } },
      { $group: { _id: "$productId", averageRating: { $avg: "$rating" }, reviewCount: { $sum: 1 } } },
    ])
    .toArray();
  const stats = agg[0] || { averageRating: 0, reviewCount: 0 };
  await products().updateOne(
    { _id: new ObjectId(productId) },
    { $set: { averageRating: Number(stats.averageRating.toFixed(1)), reviewCount: stats.reviewCount } }
  );
}
