// Home page aggregates: featured, trending, recent, creators, reviews in one call.
import { getDb } from "../config/db.js";
import * as productModel from "../models/product.model.js";
import * as reviewModel from "../models/review.model.js";

export async function homeData(req, res, next) {
  try {
    const db = getDb();

    // Featured: explicitly flagged products first, then newest approved (never empty).
    let featured = await db.collection("product")
      .find({ status: "approved", featured: true }, { projection: productModel.LIST_PROJECTION })
      .sort({ createdAt: -1 }).limit(6).toArray();
    if (featured.length < 6) {
      const extra = await db.collection("product")
        .find({ status: "approved", featured: { $ne: true } }, { projection: productModel.LIST_PROJECTION })
        .sort({ createdAt: -1 }).limit(6 - featured.length).toArray();
      featured = featured.concat(extra);
    }

    const [trending, recent, creators, recentReviews] = await Promise.all([
      db.collection("product").find({ status: "approved" }, { projection: productModel.LIST_PROJECTION }).sort({ totalSales: -1, createdAt: -1 }).limit(6).toArray(),
      db.collection("product").find({ status: "approved" }, { projection: productModel.LIST_PROJECTION }).sort({ createdAt: -1 }).limit(6).toArray(),
      // Featured creators: sellers with the most approved product sales.
      db.collection("product").aggregate([
        { $match: { status: "approved" } },
        { $group: { _id: "$sellerId", productCount: { $sum: 1 }, totalSales: { $sum: "$totalSales" }, avgRating: { $avg: "$averageRating" } } },
        { $sort: { totalSales: -1 } },
        { $limit: 4 },
        {
          $lookup: {
            from: "user",
            // After $group the seller id lives in `_id`, not `sellerId`.
            let: { sid: "$_id" },
            pipeline: [
              { $match: { $expr: { $eq: [{ $toString: "$_id" }, "$$sid"] } } },
              { $project: { name: 1, image: 1 } },
            ],
            as: "seller",
          },
        },
        { $unwind: "$seller" },
        { $project: { _id: 0, sellerId: "$_id", name: "$seller.name", image: "$seller.image", productCount: 1, totalSales: 1, avgRating: { $round: ["$avgRating", 1] } } },
      ]).toArray(),
      // At least 4 dynamic customer reviews, joined with the buyer's name/photo.
      reviewModel.recent(4),
    ]);

    // Attach buyer info to each review (small in-memory join — only 4 docs).
    const buyerIds = [...new Set(recentReviews.map((r) => r.buyerId))];
    const { ObjectId } = await import("mongodb");
    const buyers = await db.collection("user").find({
      _id: { $in: buyerIds.map((id) => (ObjectId.isValid(id) ? new ObjectId(id) : null)).filter(Boolean) },
    }).project({ name: 1, image: 1 }).toArray();
    const buyerMap = Object.fromEntries(buyers.map((b) => [String(b._id), b]));

    const reviews = recentReviews.map((r) => ({
      ...reviewModel.toReviewDTO(r),
      buyerName: buyerMap[r.buyerId]?.name || "PixelMart user",
      buyerImage: buyerMap[r.buyerId]?.image || "",
    }));

    res.json({
      featured: featured.map(productModel.toProductDTO),
      trending: trending.map(productModel.toProductDTO),
      recent: recent.map(productModel.toProductDTO),
      creators,
      reviews,
    });
  } catch (err) {
    next(err);
  }
}
