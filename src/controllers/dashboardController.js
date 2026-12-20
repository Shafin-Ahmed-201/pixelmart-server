// dashboardController.js — all stats are computed in MongoDB aggregations,
// never by fetching raw documents to the client (Challenge 3).
import { getDb } from "../config/db.js";

// The six months every monthly chart covers (oldest → newest).
function sixMonthKeys() {
  const keys = [];
  const cursor = new Date();
  cursor.setMonth(cursor.getMonth() - 5);
  cursor.setDate(1);
  cursor.setHours(0, 0, 0, 0);
  for (let i = 0; i < 6; i++) {
    keys.push({
      year: cursor.getFullYear(),
      month: cursor.getMonth() + 1,
      label: cursor.toLocaleString("en-US", { month: "short" }),
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return keys;
}

// First day of the oldest month in the window.
function windowStart(keys) {
  return new Date(keys[0].year, keys[0].month - 1, 1);
}

// Helper: revenue per month for the last 6 months (used by buyer + admin charts).
async function monthlyRevenue(match) {
  const keys = sixMonthKeys();

  const rows = await getDb()
    .collection("order")
    .aggregate([
      { $match: { ...match, status: "paid", createdAt: { $gte: windowStart(keys) } } },
      {
        $group: {
          _id: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" } },
          revenue: { $sum: "$finalAmount" },
          orders: { $sum: 1 },
        },
      },
      { $sort: { "_id.year": 1, "_id.month": 1 } },
    ])
    .toArray();

  // Fill missing months with 0 so the chart has 6 bars.
  return keys.map((k) => {
    const found = rows.find((r) => r._id.year === k.year && r._id.month === k.month);
    return {
      label: k.label,
      revenue: found ? Math.round(found.revenue * 100) / 100 : 0,
      orders: found ? found.orders : 0,
    };
  });
}

// Monthly gross sales + net earnings (90% after the 10% platform fee) for ONE seller.
// Only the seller's own line items count — never the whole order total.
async function monthlySellerSales(sellerId) {
  const keys = sixMonthKeys();

  const rows = await getDb()
    .collection("order")
    .aggregate([
      { $match: { status: "paid", createdAt: { $gte: windowStart(keys) } } },
      { $unwind: "$items" },
      { $match: { "items.sellerId": sellerId } },
      {
        $group: {
          _id: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" } },
          gross: { $sum: "$items.lineTotal" },
        },
      },
      { $sort: { "_id.year": 1, "_id.month": 1 } },
    ])
    .toArray();

  return keys.map((k) => {
    const found = rows.find((r) => r._id.year === k.year && r._id.month === k.month);
    const gross = found ? Math.round(found.gross * 100) / 100 : 0;
    return { label: k.label, gross, net: Math.round(gross * 90) / 100 };
  });
}

// New user registrations per month for the last 6 months (admin chart).
async function monthlySignups() {
  const keys = sixMonthKeys();

  const rows = await getDb()
    .collection("user")
    .aggregate([
      { $match: { createdAt: { $gte: windowStart(keys) } } },
      {
        $group: {
          _id: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" } },
          count: { $sum: 1 },
        },
      },
      { $sort: { "_id.year": 1, "_id.month": 1 } },
    ])
    .toArray();

  return keys.map((k) => {
    const found = rows.find((r) => r._id.year === k.year && r._id.month === k.month);
    return { label: k.label, count: found ? found.count : 0 };
  });
}

// GET /api/dashboard/buyer — spend, orders, reviews for the logged-in buyer.
export async function buyerStats(req, res, next) {
  try {
    const db = getDb();
    const [spend, orderCount, reviewCount, monthlySpend, byCategory] = await Promise.all([
      db.collection("order").aggregate([
        { $match: { buyerId: req.user.id, status: "paid" } },
        { $group: { _id: null, total: { $sum: "$finalAmount" } } },
      ]).toArray(),
      db.collection("order").countDocuments({ buyerId: req.user.id }),
      db.collection("review").countDocuments({ buyerId: req.user.id }),
      // Chart data: amount spent per month (paid orders only).
      monthlyRevenue({ buyerId: req.user.id }),
      // Chart data: units bought per category — items are joined to their product
      // because an order item stores productId/name/sellerId but not the category.
      db.collection("order").aggregate([
        { $match: { buyerId: req.user.id, status: "paid" } },
        { $unwind: "$items" },
        { $addFields: { productIdObj: { $convert: { input: "$items.productId", to: "objectId", onError: null, onNull: null } } } },
        { $lookup: { from: "product", localField: "productIdObj", foreignField: "_id", as: "product" } },
        { $unwind: "$product" },
        { $group: { _id: "$product.category", value: { $sum: "$items.quantity" } } },
        { $sort: { value: -1 } },
      ]).toArray(),
    ]);

    // Wishlist is embedded on the user document, so count it directly.
    const fullUser = await db.collection("user").findOne({ email: req.user.email });
    res.json({
      totalSpent: Math.round((spend[0]?.total || 0) * 100) / 100,
      orderCount,
      reviewCount,
      wishlistCount: Array.isArray(fullUser?.wishlist) ? fullUser.wishlist.length : 0,
      monthlySpend: monthlySpend.map((m) => ({ label: m.label, amount: m.revenue })),
      purchasesByCategory: byCategory.map((r) => ({ name: r._id || "Other", value: r.value })),
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/dashboard/seller — sales, earnings and top products for the seller.
export async function sellerStats(req, res, next) {
  try {
    const db = getDb();
    const match = { status: "paid", "items.sellerId": req.user.id };

    const [totals, topProducts, monthly, pendingProducts, monthlySales, productStatuses] = await Promise.all([
      // Gross revenue from my items only; net = 90% after the 10% commission.
      db.collection("order").aggregate([
        { $match: match },
        { $unwind: "$items" },
        { $match: { "items.sellerId": req.user.id } },
        { $group: { _id: null, gross: { $sum: "$items.lineTotal" }, units: { $sum: "$items.quantity" } } },
      ]).toArray(),
      db.collection("order").aggregate([
        { $match: match },
        { $unwind: "$items" },
        { $match: { "items.sellerId": req.user.id } },
        { $group: { _id: "$items.productId", name: { $first: "$items.name" }, sold: { $sum: "$items.quantity" }, revenue: { $sum: "$items.lineTotal" } } },
        { $sort: { revenue: -1 } },
        { $limit: 5 },
      ]).toArray(),
      monthlyRevenue({ "items.sellerId": req.user.id }),
      db.collection("product").countDocuments({ sellerId: req.user.id, status: "pending" }),
      // Chart data: this seller's own gross sales + net earnings per month.
      monthlySellerSales(req.user.id),
      // Chart data: how many of my products sit in each status.
      db.collection("product").aggregate([
        { $match: { sellerId: req.user.id } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]).toArray(),
    ]);

    const gross = totals[0]?.gross || 0;
    res.json({
      grossSales: Math.round(gross * 100) / 100,
      commission: Math.round(gross * 10) / 100,
      netEarnings: Math.round(gross * 90) / 100,
      unitsSold: totals[0]?.units || 0,
      productCount: await db.collection("product").countDocuments({ sellerId: req.user.id }),
      pendingProducts,
      topProducts: topProducts.map((p) => ({ productId: p._id, name: p.name, sold: p.sold, revenue: Math.round(p.revenue * 100) / 100 })),
      monthly,
      monthlySales,
      // Fixed order so the chart legend always reads Approved → Pending → Rejected → Archived.
      productStatuses: ["approved", "pending", "rejected", "suspended"].map((status) => ({
        status,
        count: productStatuses.find((s) => s._id === status)?.count || 0,
      })),
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/dashboard/admin — platform-wide stats (aggregations only).
export async function adminStats(req, res, next) {
  try {
    const db = getDb();
    const [revenue, users, productsByStatus, recentOrders, applications, monthly, topProducts, signups, categoryDistribution] = await Promise.all([
      db.collection("payment").aggregate([
        { $group: { _id: null, gross: { $sum: "$amount" }, commission: { $sum: "$commission" }, sellers: { $sum: "$sellerEarnings" } } },
      ]).toArray(),
      db.collection("user").aggregate([
        { $group: { _id: "$role", count: { $sum: 1 } } },
      ]).toArray(),
      db.collection("product").aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]).toArray(),
      db.collection("order").find({}).sort({ createdAt: -1 }).limit(5).toArray(),
      db.collection("sellerApplication").aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]).toArray(),
      monthlyRevenue({}),
      db.collection("product").aggregate([
        { $match: { status: "approved" } },
        { $sort: { totalSales: -1 } },
        { $limit: 5 },
        { $project: { name: 1, totalSales: 1, price: 1, averageRating: 1 } },
      ]).toArray(),
      // Chart data: new user registrations per month.
      monthlySignups(),
      // Chart data: how the catalog is spread across categories.
      db.collection("product").aggregate([
        { $group: { _id: "$category", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]).toArray(),
    ]);

    const roleCounts = { buyer: 0, seller: 0, admin: 0 };
    for (const row of users) roleCounts[row._id || "buyer"] = row.count;

    const statusCounts = { pending: 0, approved: 0, rejected: 0, suspended: 0 };
    for (const row of productsByStatus) statusCounts[row._id || "pending"] = row.count;

    const appCounts = { pending: 0, approved: 0, rejected: 0 };
    for (const row of applications) appCounts[row._id || "pending"] = row.count;

    res.json({
      revenue: {
        gross: Math.round((revenue[0]?.gross || 0) * 100) / 100,
        commission: Math.round((revenue[0]?.commission || 0) * 100) / 100,
        sellerPayouts: Math.round((revenue[0]?.sellers || 0) * 100) / 100,
      },
      users: roleCounts,
      products: statusCounts,
      applications: appCounts,
      orderCount: await db.collection("order").countDocuments({}),
      pendingReviewCount: 0, // reviews are self-published; kept for UI symmetry
      recentOrders: recentOrders.map((o) => ({
        id: String(o._id),
        buyerName: o.buyerName,
        amount: o.finalAmount,
        status: o.status,
        createdAt: o.createdAt,
      })),
      monthly,
      topProducts: topProducts.map((p) => ({ id: String(p._id), name: p.name, totalSales: p.totalSales, price: p.price, averageRating: p.averageRating })),
      monthlySignups: signups,
      categoryDistribution: categoryDistribution.map((c) => ({ name: c._id || "Other", value: c.count })),
    });
  } catch (err) {
    next(err);
  }
}
