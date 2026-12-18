// product.model.js — digital products. status: pending | approved | rejected | suspended.
import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";

const products = () => getDb().collection("product");

export function toProductDTO(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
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
  if (search) {
    // Regex match across name, description and tags (index on those fields in db.js).
    query.$or = [
      { name: { $regex: search, $options: "i" } },
      { description: { $regex: search, $options: "i" } },
      { tags: { $regex: search, $options: "i" } },
    ];
  }
  if (category) query.category = category;
  if (fileType) query.fileType = fileType;
  if (minPrice || maxPrice) {
    query.price = {};
    if (minPrice) query.price.$gte = Number(minPrice);
    if (maxPrice) query.price.$lte = Number(maxPrice);
  }
  if (rating) query.averageRating = { $gte: Number(rating) };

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
      .find(query)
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
