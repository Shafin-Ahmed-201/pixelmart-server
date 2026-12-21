// import { betterAuth } from "better-auth";
// import { mongodbAdapter } from "@better-auth/mongo-adapter";
// import { client } from "./db.js";

// const db = client.db("pixelmartDB");

// // Mirror of web/lib/auth.ts: same secret + same database + same additionalFields,
// // so Express can verify the session cookie issued by the Next.js auth routes.
// export const auth = betterAuth({
//   secret: process.env.BETTER_AUTH_SECRET,
//   baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3000",
//   database: mongodbAdapter(db, { client }),
//   emailAndPassword: { enabled: true, minPasswordLength: 6 },
//   user: {
//     additionalFields: {
//       // input:false = clients can never send role/status when signing up (security).
//       role: { type: "string", required: true, defaultValue: "buyer", input: false },
//       status: { type: "string", required: true, defaultValue: "active", input: false },
//       bio: { type: "string", required: false, defaultValue: "", input: true },
//       socialLinks: { type: "string", required: false, defaultValue: "", input: true },
//     },
//   },
// });


import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { client } from "./db.js";

const db = client.db("pixelmartDB");

export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET,

  baseURL: process.env.BETTER_AUTH_URL,

  database: mongodbAdapter(db, { client }),

  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
  },

  advanced: {
    defaultCookieAttributes: {
      sameSite: "none",
      secure: true,
      httpOnly: true,
    },
  },

  user: {
    additionalFields: {
      role: {
        type: "string",
        required: true,
        defaultValue: "buyer",
        input: false,
      },
      status: {
        type: "string",
        required: true,
        defaultValue: "active",
        input: false,
      },
      bio: {
        type: "string",
        required: false,
        defaultValue: "",
        input: true,
      },
      socialLinks: {
        type: "string",
        required: false,
        defaultValue: "",
        input: true,
      },
    },
  },
});