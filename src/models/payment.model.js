// payment.model.js — proof-of-payment audit log written only after Stripe verification succeeds.
import { getDb } from "../config/db.js";

const payments = () => getDb().collection("payment");

export function create(doc) {
  return payments().insertOne(doc);
}

// 90% of the order goes to the seller, 10% is the platform commission.
export function splitAmount(total) {
  const commission = Math.round(total * 10) / 100;
  return { sellerEarnings: Math.round((total - commission) * 100) / 100, commission };
}
