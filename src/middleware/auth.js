import { auth } from "../config/auth.js";

// Builds a Headers object from the Express request so Better Auth can verify the session cookie.
function toHeaders(req) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value);
  }
  return headers;
}

// Verifies the Better Auth session on every protected route.
// NEVER trust client-sent userId/role — everything comes from the verified session.
export async function verifyToken(req, res, next) {
  try {
    const session = await auth.api.getSession({ headers: toHeaders(req) });
    console.log(session)
    if (!session?.user) return res.status(401).json({ message: "Not authenticated" });
    // Blocked accounts lose access to all protected actions.
    if (session.user.status === "blocked") {
      return res.status(403).json({ message: "Your account has been blocked" });
    }
    req.user = session.user; // { id, name, email, role, status, photoURL, ... }
    next();
  } catch (err) {
    next(err);
  }
}

// Role guards — run after verifyToken.
export function verifyAdmin(req, res, next) {
  if (req.user?.role !== "admin") return res.status(403).json({ message: "Admin access required" });
  next();
}
export function verifySeller(req, res, next) {
  if (req.user?.role !== "seller" && req.user?.role !== "admin") {
    return res.status(403).json({ message: "Seller access required" });
  }
  next();
}
export function verifyBuyer(req, res, next) {
  if (req.user?.role !== "buyer" && req.user?.role !== "admin") {
    return res.status(403).json({ message: "Buyer access required" });
  }
  next();
}

// Optional session: attaches req.user when a valid session exists, but never rejects.
// Used on public routes (product details) so guests and logged-in users share one endpoint.
export async function attachUser(req, res, next) {
  try {
    const session = await auth.api.getSession({ headers: toHeaders(req) });
    if (session?.user && session.user.status !== "blocked") req.user = session.user;
  } catch {
    // No/invalid session — treat as guest.
  }
  next();
}
