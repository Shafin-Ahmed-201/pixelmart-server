// dashboardController.js — all stats are computed in MongoDB aggregations,
// never by fetching raw documents to the client (Challenge 3).
import { getDb } from "../config/db.js";

// Helper: revenue per month for the last 6 months (used by seller + admin charts).
async function monthlyRevenue(match) {
  const since = new Date();
  since.setMonth(since.getMonth() - 5);
  since.setDate(1);
  since.setHours(0, 0, 0, 0);

  const rows = await getDb()
    .collection("order")
    .aggregate([
      { $match: { ...match, status: "paid", createdAt: { $gte: since } } },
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
  const out = [];
  const cursor = new Date();
  cursor.setMonth(cursor.getMonth() - 5);
  cursor.setDate(1);
  cursor.setHours(0, 0, 0, 0);
  for (let i = 0; i < 6; i++) {
    const key = { year: cursor.getFullYear(), month: cursor.getMonth() + 1 };
    const found = rows.find((r) => r._id.year === key.year && r._id.month === key.month);
    out.push({
      label: cursor.toLocaleString("en-US", { month: "short" }),
      revenue: found ? Math.round(found.revenue * 100) / 100 : 0,
      orders: found ? found.orders : 0,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return out;
}

// GET /api/dashboard/buyer — spend, orders, reviews for the logged-in buyer.
export async function buyerStats(req, res, next) {
  try {
    const db = getDb();
    const [spend, orderCount, reviewCount] = await Promise.all([
      db.collection("order").aggregate([
        { $match: { buyerId: req.user.id, status: "paid" } },
        { $group: { _id: null, total: { $sum: "$finalAmount" } } },
      ]).toArray(),
      db.collection("order").countDocuments({ buyerId: req.user.id }),
      db.collection("review").countDocuments({ buyerId: req.user.id }),
    ]);

    // Wishlist is embedded on the user document, so count it directly.
    const fullUser = await db.collection("user").findOne({ email: req.user.email });
    res.json({
      totalSpent: Math.round((spend[0]?.total || 0) * 100) / 100,
      orderCount,
      reviewCount,
      wishlistCount: Array.isArray(fullUser?.wishlist) ? fullUser.wishlist.length : 0,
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

    const [totals, topProducts, monthly, pendingProducts] = await Promise.all([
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
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/dashboard/admin — platform-wide stats (aggregations only).
export async function adminStats(req, res, next) {
  try {
    const db = getDb();
    const [revenue, users, productsByStatus, recentOrders, applications, monthly, topProducts] = await Promise.all([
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
    });
  } catch (err) {
    next(err);
  }
}
