// user.model.js — reads/writes the Better Auth `user` collection.
import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";

const users = () => getDb().collection("user");

// Better Auth stores _id as ObjectId, but API responses always expose `id` as a string.
export function toUserDTO(doc) {
  if (!doc) return null;
  const { _id, password, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

export async function findById(id) {
  if (!ObjectId.isValid(id)) return null;
  const doc = await users().findOne({ _id: new ObjectId(id) });
  return doc ? { ...doc, id: String(doc._id) } : null;
}

export function findByEmail(email) {
  return users().findOne({ email });
}

// Only these fields can be written from user-facing controllers.
export function updateProfile(id, patch) {
  const allowed = ["name", "image", "bio", "phone", "area", "socialLinks"];
  const $set = {};
  for (const key of allowed) if (patch[key] !== undefined) $set[key] = patch[key];
  if (!Object.keys($set).length) return Promise.resolve(null);
  return users().findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set },
    { returnDocument: "after" }
  );
}

// Wishlist uses $addToSet / $pull so duplicates are impossible and removal is atomic.
export function addToWishlist(userId, productId) {
  return users().updateOne(
    { _id: new ObjectId(userId) },
    { $addToSet: { wishlist: productId } }
  );
}

export function removeFromWishlist(userId, productId) {
  return users().updateOne(
    { _id: new ObjectId(userId) },
    { $pull: { wishlist: productId } }
  );
}
