// userController.js — profile, wishlist and admin user management.
import * as userModel from "../models/user.model.js";
import * as productModel from "../models/product.model.js";
import { getDb } from "../config/db.js";
import { ObjectId } from "mongodb";
import { toSearchPattern } from "../utils/sanitize.js";

// GET /api/users/me — profile straight from the verified session + DB.
export async function getMe(req, res, next) {
  try {
    const user = await userModel.findById(req.user.id);
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json({ user: userModel.toUserDTO(user) });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/users/me — safe profile fields only.
// role/status are intentionally NOT editable here: preventing self role/status changes.
export async function updateMe(req, res, next) {
  try {
    const patch = {};
    const fields = ["name", "image", "bio", "phone", "area", "socialLinks"];
    for (const key of fields) {
      if (req.body[key] === undefined) continue;
      if (typeof req.body[key] !== "string") return res.status(400).json({ message: `${key} must be a string` });
      patch[key] = req.body[key];
    }

    const updated = await userModel.updateProfile(req.user.id, patch);
    if (!updated) return res.status(400).json({ message: "Nothing to update" });
    res.json({ user: userModel.toUserDTO(updated) });
  } catch (err) {
    next(err);
  }
}

// GET /api/users/me/wishlist — expands wishlist ids into approved products.
export async function getWishlist(req, res, next) {
  try {
    const user = await userModel.findById(req.user.id);
    const ids = (user?.wishlist || []).filter((id) => typeof id === "string" && id.length);
    if (!ids.length) return res.json({ products: [] });

    const objectIds = ids.map((id) => (ObjectId.isValid(id) ? new ObjectId(id) : null)).filter(Boolean);
    const items = await getDb()
      .collection("product")
      .find({ _id: { $in: objectIds }, status: "approved" }, { projection: productModel.LIST_PROJECTION })
      .toArray();
    res.json({ products: items.map(productModel.toProductDTO) });
  } catch (err) {
    next(err);
  }
}

// POST /api/users/me/wishlist/:productId — $addToSet prevents duplicates.
export async function addWishlist(req, res, next) {
  try {
    const product = await productModel.findById(req.params.productId);
    if (!product || product.status !== "approved") return res.status(404).json({ message: "Product not found" });
    await userModel.addToWishlist(req.user.id, product.id);
    res.json({ message: "Added to wishlist" });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/users/me/wishlist/:productId — $pull removes it.
export async function removeWishlist(req, res, next) {
  try {
    await userModel.removeFromWishlist(req.user.id, req.params.productId);
    res.json({ message: "Removed from wishlist" });
  } catch (err) {
    next(err);
  }
}

// GET /api/users — admin list with pagination (reuses the same page/limit shape).
export async function listUsers(req, res, next) {
  try {
    const { page = 1, limit = 10, search = "" } = req.query;
    const pageSize = Math.min(Number(limit) || 10, 50);
    const currentPage = Math.max(Number(page) || 1, 1);
    const term = toSearchPattern(search);
    const query = term
      ? { $or: [{ name: { $regex: term, $options: "i" } }, { email: { $regex: term, $options: "i" } }] }
      : {};

    const [items, totalCount] = await Promise.all([
      getDb().collection("user").find(query).sort({ createdAt: -1 }).skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
      getDb().collection("user").countDocuments(query),
    ]);
    res.json({
      users: items.map(userModel.toUserDTO),
      totalCount,
      currentPage,
      totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
      pageSize,
    });
  } catch (err) {
    next(err);
  }
}

// Count of accounts that can still act as admin — used to protect the last one.
async function countActiveAdmins(excludeId = null) {
  const query = { role: "admin", status: { $ne: "blocked" } };
  // Better Auth keeps ids as `_id` (ObjectId) — exclude the target by _id.
  if (excludeId && ObjectId.isValid(excludeId)) query._id = { $ne: new ObjectId(excludeId) };
  return getDb().collection("user").countDocuments(query);
}

// PATCH /api/users/:id — admin changes role/status (never yourself).
export async function updateUser(req, res, next) {
  try {
    if (req.params.id === req.user.id) {
      return res.status(400).json({ message: "You cannot change your own role or status" });
    }
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ message: "Invalid user id" });
    const target = await userModel.findById(req.params.id);
    if (!target) return res.status(404).json({ message: "User not found" });

    const patch = {};
    if (req.body.role !== undefined) {
      if (!["buyer", "seller", "admin"].includes(req.body.role)) {
        return res.status(400).json({ message: "Invalid role" });
      }
      // Never demote the only remaining active admin.
      if (target.role === "admin" && req.body.role !== "admin" && (await countActiveAdmins(target.id)) === 0) {
        return res.status(400).json({ message: "Cannot demote the last active admin" });
      }
      patch.role = req.body.role;
    }
    if (req.body.status !== undefined) {
      if (!["active", "blocked"].includes(req.body.status)) return res.status(400).json({ message: "Invalid status" });
      if (target.role === "admin" && req.body.status === "blocked" && (await countActiveAdmins(target.id)) === 0) {
        return res.status(400).json({ message: "Cannot block the last active admin" });
      }
      patch.status = req.body.status;
    }

    const updated = await getDb()
      .collection("user")
      .findOneAndUpdate({ _id: target._id }, { $set: patch }, { returnDocument: "after" });
    res.json({ user: userModel.toUserDTO(updated) });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/users/:id — admin removes an account (last active admin is protected).
export async function deleteUser(req, res, next) {
  try {
    if (req.params.id === req.user.id) {
      return res.status(400).json({ message: "You cannot delete your own account here" });
    }
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ message: "Invalid user id" });
    const target = await userModel.findById(req.params.id);
    if (!target) return res.status(404).json({ message: "User not found" });
    if (target.role === "admin" && (await countActiveAdmins(target.id)) === 0) {
      return res.status(400).json({ message: "Cannot delete the last active admin" });
    }
    await getDb().collection("user").deleteOne({ _id: target._id });
    res.json({ message: "User deleted" });
  } catch (err) {
    next(err);
  }
}
