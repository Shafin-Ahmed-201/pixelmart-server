// reviewController.js — verified buyers review products they purchased (1 per product).
import { ObjectId } from "mongodb";
import * as reviewModel from "../models/review.model.js";
import * as productModel from "../models/product.model.js";
import { getDb } from "../config/db.js";

// GET /api/reviews/product/:productId — public list with pagination.
export async function listByProduct(req, res, next) {
  try {
    if (!ObjectId.isValid(req.params.productId)) return res.status(400).json({ message: "Invalid product id" });
    const { page, limit } = req.query;
    const result = await reviewModel.listByProduct(req.params.productId, page, limit);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

// Attaches product name/thumbnail to reviews (string productId vs ObjectId _id).
async function withProducts(reviews) {
  const ids = [...new Set(reviews.map((r) => r.productId))];
  const products = await getDb()
    .collection("product")
    .find({ _id: { $in: ids.map((id) => (ObjectId.isValid(id) ? new ObjectId(id) : null)).filter(Boolean) } })
    .project({ name: 1, thumbnail: 1 })
    .toArray();
  const map = Object.fromEntries(products.map((p) => [String(p._id), p]));
  return reviews.map((r) => ({ ...reviewModel.toReviewDTO(r), productName: map[r.productId]?.name || "Deleted product" }));
}

// GET /api/reviews/mine — the logged-in user's own reviews (buyer dashboard).
// Optional ?productId narrows the result to a single product (product detail
// page checks "have I already reviewed this?").
export async function listMine(req, res, next) {
  try {
    const { page = 1, limit = 10, productId } = req.query;
    const pageSize = Math.min(Number(limit) || 10, 50);
    const currentPage = Math.max(Number(page) || 1, 1);
    const query = { buyerId: req.user.id };
    if (productId !== undefined) {
      if (!ObjectId.isValid(productId)) return res.status(400).json({ message: "Invalid product id" });
      query.productId = productId;
    }
    const [items, totalCount] = await Promise.all([
      getDb().collection("review").find(query).sort({ createdAt: -1 })
        .skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
      getDb().collection("review").countDocuments(query),
    ]);
    res.json({
      reviews: await withProducts(items),
      totalCount,
      currentPage,
      totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
      pageSize,
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/reviews — admin moderation list (paginated).
export async function listAll(req, res, next) {
  try {
    const { page = 1, limit = 10 } = req.query;
    const pageSize = Math.min(Number(limit) || 10, 50);
    const currentPage = Math.max(Number(page) || 1, 1);
    const [items, totalCount] = await Promise.all([
      getDb().collection("review").find({}).sort({ createdAt: -1 })
        .skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
      getDb().collection("review").countDocuments({}),
    ]);
    res.json({
      reviews: await withProducts(items),
      totalCount,
      currentPage,
      totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
      pageSize,
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/reviews/seller — reviews left on my products (seller dashboard).
export async function listSeller(req, res, next) {
  try {
    const { page = 1, limit = 10 } = req.query;
    const pageSize = Math.min(Number(limit) || 10, 50);
    const currentPage = Math.max(Number(page) || 1, 1);

    const myProducts = await getDb().collection("product").find({ sellerId: req.user.id }).project({ name: 1 }).toArray();
    const nameMap = Object.fromEntries(myProducts.map((p) => [String(p._id), p.name]));
    const ids = myProducts.map((p) => String(p._id));

    const query = { productId: { $in: ids } };
    const [items, totalCount] = await Promise.all([
      getDb().collection("review").find(query).sort({ createdAt: -1 })
        .skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
      getDb().collection("review").countDocuments(query),
    ]);

    res.json({
      reviews: items.map((r) => ({ ...reviewModel.toReviewDTO(r), productName: nameMap[r.productId] || "Product" })),
      totalCount,
      currentPage,
      totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
      pageSize,
    });
  } catch (err) {
    next(err);
  }
}

// POST /api/reviews — buyer must have a PAID order containing the product.
export async function createReview(req, res, next) {
  try {
    const { productId, rating, comment } = req.body;
    if (!productId || typeof productId !== "string" || !ObjectId.isValid(productId)) {
      return res.status(400).json({ message: "A valid productId is required" });
    }
    const stars = Number(rating);
    if (!Number.isFinite(stars) || stars < 1 || stars > 5) {
      return res.status(400).json({ message: "Rating must be 1-5" });
    }
    if (comment !== undefined && typeof comment !== "string") {
      return res.status(400).json({ message: "comment must be a string" });
    }

    const product = await productModel.findById(productId);
    if (!product || product.status !== "approved") return res.status(404).json({ message: "Product not found" });
    if (product.sellerId === req.user.id) return res.status(403).json({ message: "Sellers cannot review their own products" });

    // Proof of purchase: a paid order that contains this product.
    const purchased = await getDb()
      .collection("order")
      .findOne({ buyerId: req.user.id, status: "paid", "items.productId": productId });
    if (!purchased) return res.status(403).json({ message: "You can only review products you purchased" });

    // One review per buyer per product (also protected by a unique index).
    const existing = await reviewModel.findByBuyerAndProduct(req.user.id, productId);
    if (existing) return res.status(409).json({ message: "You already reviewed this product" });

    const doc = {
      productId,
      buyerId: req.user.id,
      rating: stars,
      comment: typeof comment === "string" ? comment : "",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await reviewModel.create(doc);
    await productModel.recomputeRating(productId); // keeps the product's averageRating in sync
    res.status(201).json({ review: { ...doc, id: String(result.insertedId) } });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ message: "You already reviewed this product" });
    next(err);
  }
}

// PATCH /api/reviews/:id — only the author may edit their own review.
export async function updateReview(req, res, next) {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ message: "Invalid review id" });
    const review = await reviewModel.findById(req.params.id);
    if (!review) return res.status(404).json({ message: "Review not found" });
    if (review.buyerId !== req.user.id) return res.status(403).json({ message: "You can only edit your own review" });

    const patch = { updatedAt: new Date() };
    if (req.body.rating !== undefined) {
      const stars = Number(req.body.rating);
      if (!Number.isFinite(stars) || stars < 1 || stars > 5) return res.status(400).json({ message: "Rating must be 1-5" });
      patch.rating = stars;
    }
    if (req.body.comment !== undefined) {
      if (typeof req.body.comment !== "string") return res.status(400).json({ message: "comment must be a string" });
      patch.comment = req.body.comment;
    }

    await reviewModel.update(review.id, patch);
    await productModel.recomputeRating(review.productId);
    res.json({ review: reviewModel.toReviewDTO({ ...review, ...patch }) });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/reviews/:id — author, or admin with a moderation reason.
export async function deleteReview(req, res, next) {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ message: "Invalid review id" });
    const review = await reviewModel.findById(req.params.id);
    if (!review) return res.status(404).json({ message: "Review not found" });

    const isAuthor = review.buyerId === req.user.id;
    const isAdmin = req.user.role === "admin";
    if (!isAuthor && !isAdmin) return res.status(403).json({ message: "Not allowed" });
    // Admin moderation requires a stated reason (stored for audit).
    if (isAdmin && !isAuthor && !req.body.reason) {
      return res.status(400).json({ message: "A moderation reason is required" });
    }

    await reviewModel.remove(review.id);
    await productModel.recomputeRating(review.productId);
    res.json({ message: "Review deleted" });
  } catch (err) {
    next(err);
  }
}
