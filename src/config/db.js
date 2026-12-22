import "dotenv/config";
import { MongoClient } from "mongodb";

// One shared connection for the whole API (no ORM — plain mongodb driver, simple & beginner-friendly).
const client = new MongoClient(process.env.MONGODB_URI);
let ready = false;

export async function connectDB() {
  if (!ready) {
    await client.connect();
    ready = true;
  }
  // Same database name the Next.js Better Auth setup uses (web/lib/auth.ts).
  const db = client.db("pixelmartDB");
  current = db;
  await ensureIndexes(db);
  return db;
}

// Synchronous accessor used by models/controllers after connectDB() ran at startup.
let current = null;
export function getDb() {
  if (!current) throw new Error("Database not connected — call connectDB() first");
  return current;
}

export { client };

// Indexes on frequently queried fields (search/filter/pagination performance).
// Best-effort: if one fails (e.g. duplicate index from a previous run) the rest
// still apply and the server keeps running.
async function ensureIndexes(db) {
  if (ensureIndexes.done) return;
  try {
    await Promise.all([
      // Catalog: public listing filters/sorts.
      db.collection("product").createIndex({ status: 1, createdAt: -1 }),
      db.collection("product").createIndex({ status: 1, featured: 1, createdAt: -1 }),
      db.collection("product").createIndex({ category: 1 }),
      db.collection("product").createIndex({ price: 1 }),
      db.collection("product").createIndex({ totalSales: -1 }),
      db.collection("product").createIndex({ sellerId: 1, createdAt: -1 }),
      // Text index powers the `search` query param.
      db.collection("product").createIndex({ name: "text", description: "text", tags: "text" }),
      // Orders: buyer history, admin status filter, seller sales, Stripe verification.
      db.collection("order").createIndex({ buyerId: 1, createdAt: -1 }),
      db.collection("order").createIndex({ status: 1, createdAt: -1 }),
      db.collection("order").createIndex({ "items.sellerId": 1 }),
      db.collection("order").createIndex({ stripeSessionId: 1 }),
      // Reviews: per-product lists, per-buyer lists, one-per-buyer-per-product.
      db.collection("review").createIndex({ productId: 1 }),
      db.collection("review").createIndex({ buyerId: 1 }),
      db.collection("review").createIndex({ buyerId: 1, productId: 1 }, { unique: true }),
      db.collection("sellerApplication").createIndex({ userId: 1 }),
    ]);
    ensureIndexes.done = true;
  } catch (err) {
    console.warn("Index setup skipped:", err.message);
  }
}
