// coupon.model.js — coupons live inside a single settings document so the database
// stays at the 6 core collections (product, order, review, sellerApplication, payment, user).
import { getDb } from "../config/db.js";

const SETTINGS_ID = "app-settings";

const settings = () => getDb().collection("settings");

export async function getCoupons() {
  const doc = await settings().findOne({ _id: SETTINGS_ID });
  if (!doc) return [];
  return doc.coupons || [];
}

export async function saveCoupons(coupons) {
  await settings().updateOne(
    { _id: SETTINGS_ID },
    { $set: { coupons } },
    { upsert: true }
  );
  return coupons;
}
