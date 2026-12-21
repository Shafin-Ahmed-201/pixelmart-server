import { betterAuth } from "better-auth";
import { bearer } from "better-auth/plugins/bearer";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { client } from "./db.js";

const db = client.db("pixelmartDB");

const isProduction = process.env.NODE_ENV === "production";

// Browser origins allowed to use the auth routes: the deployed frontend
// (CLIENT_URL) plus localhost during development.
const trustedOrigins = [process.env.CLIENT_URL, "http://localhost:3000"].filter(Boolean);

// Mirror of web/lib/auth.ts: same secret + same database + same additionalFields,
// so Express can verify the session cookie issued by the Next.js auth routes.
export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3000",
  database: mongodbAdapter(db, { client }),
  emailAndPassword: { enabled: true, minPasswordLength: 6 },
  trustedOrigins,
  // Cookies: in production the frontend and backend live on different domains,
  // so the session cookie must allow cross-site sends (HTTPS only). Local
  // development keeps Better Auth's defaults (SameSite=Lax, Secure off) for HTTP.
  ...(isProduction
    ? {
        advanced: {
          defaultCookieAttributes: { sameSite: "none", secure: true, httpOnly: true },
        },
      }
    : {}),
  // Fallback for direct cross-origin calls (NEXT_PUBLIC_API_URL pointing at
  // this API instead of the Next.js proxy): verifyToken then reads the session
  // from an `Authorization: Bearer <session token>` header as well as from the
  // cookie. Both paths are verified with the same secret against the same DB.
  plugins: [bearer()],
  user: {
    additionalFields: {
      // input:false = clients can never send role/status when signing up (security).
      role: { type: "string", required: true, defaultValue: "buyer", input: false },
      status: { type: "string", required: true, defaultValue: "active", input: false },
      bio: { type: "string", required: false, defaultValue: "", input: true },
      socialLinks: { type: "string", required: false, defaultValue: "", input: true },
    },
  },
});


