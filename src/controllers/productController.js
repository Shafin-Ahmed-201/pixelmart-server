// productController.js — public catalog + seller/admin product management.
import { ObjectId } from "mongodb";
import * as productModel from "../models/product.model.js";
import { getDb } from "../config/db.js";

// GET /api/products — public listing: search, filter, sort, pagination.
export async function listProducts(req, res, next) {
  try {
    const result = await productModel.searchApproved(req.query);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

// GET /api/products/mine — the seller's own products (any status, so they see pending/rejected).
export async function listMine(req, res, next) {
  try {
    const { page = 1, limit = 10, status = "" } = req.query;
    const pageSize = Math.min(Number(limit) || 10, 50);
    const currentPage = Math.max(Number(page) || 1, 1);
    const query = { sellerId: req.user.id };
    if (status) query.status = String(status);

    const db = getDb();
    const [items, totalCount] = await Promise.all([
      db.collection("product").find(query, { projection: productModel.LIST_PROJECTION }).sort({ createdAt: -1 })
        .skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
      db.collection("product").countDocuments(query),
    ]);
    res.json({
      products: items.map(productModel.toProductDTO),
      totalCount,
      currentPage,
      totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
      pageSize,
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/products/admin — admin list of ALL statuses with ?status= filter.
export async function listAdmin(req, res, next) {
  try {
    const { status, page = 1, limit = 10 } = req.query;
    const pageSize = Math.min(Number(limit) || 10, 50);
    const currentPage = Math.max(Number(page) || 1, 1);
    const query = status ? { status: String(status) } : {};

    const db = getDb();
    const [items, totalCount] = await Promise.all([
      db.collection("product").find(query, { projection: productModel.LIST_PROJECTION }).sort({ createdAt: -1 })
        .skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
      db.collection("product").countDocuments(query),
    ]);
    res.json({
      products: items.map(productModel.toProductDTO),
      totalCount,
      currentPage,
      totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
      pageSize,
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/products/featured — exactly 6 featured products for the home page.
export async function listFeatured(req, res, next) {
  try {
    const db = getDb();
    // Prefer explicitly featured approved products, fall back to newest so the section is never empty.
    let items = await db
      .collection("product")
      .find({ status: "approved", featured: true }, { projection: productModel.LIST_PROJECTION })
      .sort({ createdAt: -1 })
      .limit(6)
      .toArray();
    if (items.length < 6) {
      const extra = await db
        .collection("product")
        .find({ status: "approved", featured: { $ne: true } }, { projection: productModel.LIST_PROJECTION })
        .sort({ createdAt: -1 })
        .limit(6 - items.length)
        .toArray();
      items = items.concat(extra);
    }
    res.json({ products: items.map(productModel.toProductDTO) });
  } catch (err) {
    next(err);
  }
}

// GET /api/products/trending — sorted by totalSales (Challenge: trending section).
export async function listTrending(req, res, next) {
  try {
    const items = await getDb()
      .collection("product")
      .find({ status: "approved" }, { projection: productModel.LIST_PROJECTION })
      .sort({ totalSales: -1, createdAt: -1 })
      .limit(8)
      .toArray();
    res.json({ products: items.map(productModel.toProductDTO) });
  } catch (err) {
    next(err);
  }
}

// GET /api/products/recent — "Recently Added" home section.
export async function listRecent(req, res, next) {
  try {
    const items = await getDb()
      .collection("product")
      .find({ status: "approved" }, { projection: productModel.LIST_PROJECTION })
      .sort({ createdAt: -1 })
      .limit(8)
      .toArray();
    res.json({ products: items.map(productModel.toProductDTO) });
  } catch (err) {
    next(err);
  }
}

// GET /api/products/creators — featured sellers via aggregation ($group + $lookup).
export async function listCreators(req, res, next) {
  try {
    const creators = await getDb()
      .collection("product")
      .aggregate([
        { $match: { status: "approved" } },
        {
          $group: {
            _id: "$sellerId",
            productCount: { $sum: 1 },
            totalSales: { $sum: "$totalSales" },
            avgRating: { $avg: "$averageRating" },
          },
        },
        { $sort: { totalSales: -1 } },
        { $limit: 6 },
        // Join the seller profile. sellerId is a string while _id is an ObjectId,
        // so compare them as strings inside the lookup pipeline.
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
        {
          $project: {
            _id: 0,
            sellerId: "$_id",
            name: "$seller.name",
            image: "$seller.image",
            productCount: 1,
            totalSales: 1,
            avgRating: { $round: ["$avgRating", 1] },
          },
        },
      ])
      .toArray();
    res.json({ creators });
  } catch (err) {
    next(err);
  }
}

// Display name of the seller — used by the cart and product page.
// sellerId is stored as a string while user._id is an ObjectId, so match them as strings.
async function getSellerName(sellerId) {
  if (!sellerId) return "";
  const query = ObjectId.isValid(sellerId) ? { _id: new ObjectId(sellerId) } : { _id: sellerId };
  const seller = await getDb().collection("user").findOne(query, { projection: { name: 1 } });
  return seller?.name || "";
}

// GET /api/products/:id — public for approved; seller/admin can also see their own/pending.
export async function getProduct(req, res, next) {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ message: "Invalid product id" });
    const product = await productModel.findById(req.params.id);
    if (!product) return res.status(404).json({ message: "Product not found" });

    const isOwner = product.sellerId === req.user?.id;
    const isStaff = req.user?.role === "admin";
    if (product.status !== "approved" && !isOwner && !isStaff) {
      return res.status(404).json({ message: "Product not found" });
    }

    const dto = { ...productModel.toProductDTO(product), sellerName: await getSellerName(product.sellerId) };
    res.json({ product: dto });
  } catch (err) {
    next(err);
  }
}

// POST /api/products — seller creates a product; it starts as `pending` for admin review.
export async function createProduct(req, res, next) {
  try {
    const { name, description, price, category, fileType, tags, previewUrl, fileKey, thumbnail, discountPercent } = req.body;

    // Required text fields must be non-empty strings.
    if (typeof name !== "string" || typeof description !== "string" || typeof category !== "string" || typeof fileType !== "string") {
      return res.status(400).json({ message: "name, description, category and fileType must be strings" });
    }
    if (!name.trim() || !description.trim() || !category.trim() || !fileType.trim()) {
      return res.status(400).json({ message: "name, description, price, category and fileType are required" });
    }

    const unitPrice = Number(price);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      return res.status(400).json({ message: "price must be a non-negative number" });
    }
    const discount = discountPercent === undefined ? 0 : Number(discountPercent);
    if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
      return res.status(400).json({ message: "discountPercent must be between 0 and 100" });
    }

    // fileKey is only a storage identifier — the actual file stays private in storage.
    const doc = {
      name,
      description,
      price: unitPrice,
      category,
      fileType,
      tags: Array.isArray(tags) ? tags.filter((t) => typeof t === "string").slice(0, 20) : [],
      thumbnail: typeof thumbnail === "string" ? thumbnail : "",
      previewUrl: typeof previewUrl === "string" ? previewUrl : "",
      fileKey: typeof fileKey === "string" ? fileKey : "",
      discountPercent: discount,
      sellerId: req.user.id,
      status: "pending",
      rejectionReason: "",
      totalSales: 0,
      averageRating: 0,
      reviewCount: 0,
      featured: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await productModel.create(doc);
    res.status(201).json({ product: { ...doc, id: String(result.insertedId) } });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/products/:id — owner edits their product; admin sets status (+ reason on reject).
export async function updateProduct(req, res, next) {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ message: "Invalid product id" });
    const product = await productModel.findById(req.params.id);
    if (!product) return res.status(404).json({ message: "Product not found" });

    const isAdmin = req.user.role === "admin";
    const isOwner = product.sellerId === req.user.id;
    if (!isAdmin && !isOwner) return res.status(403).json({ message: "Not your product" });

    const patch = {};

    // Seller-editable text fields — only plain strings are accepted.
    const textFields = ["name", "description", "category", "fileType", "previewUrl", "fileKey", "thumbnail"];
    for (const key of textFields) {
      const value = req.body[key];
      if (value === undefined) continue;
      if (typeof value !== "string") return res.status(400).json({ message: `${key} must be a string` });
      patch[key] = value;
    }
    if (req.body.tags !== undefined) {
      if (!Array.isArray(req.body.tags)) return res.status(400).json({ message: "tags must be an array" });
      patch.tags = req.body.tags.filter((t) => typeof t === "string").slice(0, 20);
    }
    if (req.body.price !== undefined) {
      const price = Number(req.body.price);
      if (!Number.isFinite(price) || price < 0) return res.status(400).json({ message: "price must be a non-negative number" });
      patch.price = price;
    }
    if (req.body.discountPercent !== undefined) {
      const discount = Number(req.body.discountPercent);
      if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
        return res.status(400).json({ message: "discountPercent must be between 0 and 100" });
      }
      patch.discountPercent = discount;
    }

    // Only the admin can approve/reject, and a rejection reason is mandatory.
    if (isAdmin && req.body.status !== undefined) {
      if (!["approved", "rejected", "suspended", "pending"].includes(req.body.status)) {
        return res.status(400).json({ message: "Invalid status" });
      }
      if (req.body.status === "rejected" && !req.body.rejectionReason) {
        return res.status(400).json({ message: "A rejection reason is required" });
      }
      patch.status = req.body.status;
      patch.rejectionReason = req.body.status === "rejected" ? String(req.body.rejectionReason) : "";
    }
    if (isAdmin && req.body.featured !== undefined) patch.featured = Boolean(req.body.featured);
    // Sellers can never self-approve by sending status in the body (it is only read for admins above).

    if (!Object.keys(patch).length) return res.status(400).json({ message: "Nothing to update" });

    patch.updatedAt = new Date();
    await productModel.update(product.id, patch);
    res.json({ product: productModel.toProductDTO({ ...product, ...patch }) });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/products/:id — owner or admin.
export async function deleteProduct(req, res, next) {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ message: "Invalid product id" });
    const product = await productModel.findById(req.params.id);
    if (!product) return res.status(404).json({ message: "Product not found" });
    if (product.sellerId !== req.user.id && req.user.role !== "admin") {
      return res.status(403).json({ message: "Not your product" });
    }
    await productModel.remove(product.id);
    res.json({ message: "Product deleted" });
  } catch (err) {
    next(err);
  }
}
