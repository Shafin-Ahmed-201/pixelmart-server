import { auth } from "../config/auth.js";

// Builds a Headers object from the Express request so Better Auth can verify
// the session — from the cookie (localhost) or the Authorization header (production).
function toHeaders(req) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value);
  }
  return headers;
}

// Verifies the Better Auth session on every protected route.
// Reads the session from either the cookie (localhost) or an
// `Authorization: Bearer <session token>` header (production, cross-domain).
// NEVER trust client-sent userId/role — everything comes from the verified session.
export async function verifyToken(req, res, next) {
  try {
    const session = await auth.api.getSession({ headers: toHeaders(req) });
    if (!session?.user) {
      // TEMP debug log (cookie NAMES only — never values or secrets): shows in
      // the Vercel logs whether the request arrived without credentials at all.
      const cookieNames = (req.headers.cookie || "")
        .split(";")
        .map((part) => part.split("=")[0].trim())
        .filter(Boolean);
      const hasBearer = req.headers.authorization?.startsWith("Bearer ");
      const reason =
        cookieNames.length || hasBearer
          ? "credentials arrived but were rejected — check the session is not expired and that BETTER_AUTH_SECRET + BETTER_AUTH_URL are identical in the web and api projects"
          : "no session cookie or Authorization header reached the API";
      console.warn(
        `[auth] 401 ${req.method} ${req.originalUrl} - session cookie: ${
          cookieNames.length ? cookieNames.join(", ") : "MISSING"
        } | Authorization bearer: ${hasBearer ? "present" : "MISSING"} | ${reason}`
      );
      return res.status(401).json({ message: "Not authenticated" });
    }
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
