import Stripe from "stripe";

// Stripe client — secret key stays in .env, never hardcoded.
export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
