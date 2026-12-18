// aiController.js — AI product recommendations via the Gemini REST API (plain fetch).
import { getDb } from "../config/db.js";
import { toProductDTO } from "../models/product.model.js";

const MODEL = process.env.GEMINI_AI_MODEL || "gemma-4-26b-a4b-it";

// POST /api/ai/recommend — { query: "something for video editing" }
// Flow: fetch a lightweight list of approved products → ask the AI which fit → return those ids.
export async function recommend(req, res, next) {
  try {
    const query = String(req.body.query || "").trim();
    if (!query) return res.status(400).json({ message: "query is required" });
    if (!process.env.GEMINI_API_KEY) return res.status(500).json({ message: "AI is not configured" });

    // Lightweight catalog (id, name, category, price only) — keeps the prompt small and cheap.
    const products = await getDb()
      .collection("product")
      .find({ status: "approved" })
      .project({ name: 1, category: 1, price: 1, description: 1, fileType: 1 })
      .limit(60)
      .toArray();

    if (!products.length) return res.json({ productIds: [] });

    const catalog = products
      .map((p) => `${String(p._id)} | ${p.name} | ${p.category} | $${p.price}`)
      .join("\n");

    const prompt = `You are a product recommender for PixelMart, a digital product marketplace.
User query: "${query}"

Choose at most 4 products from this catalog that best match the query.
Only reply with a JSON array of product ids, for example: ["id1","id2"]
If nothing matches, reply with [].

Catalog (id | name | category | price):
${catalog}`;

    // Gemini REST call — no SDK needed, just fetch.
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${process.env.GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      }
    );
    if (!response.ok) {
      const detail = await response.text();
      console.warn("Gemini API error:", response.status, detail.slice(0, 300));
      return res.status(502).json({ message: "AI request failed" });
    }

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";

    // The model sometimes wraps the array in prose/markdown — pull the [...] part out.
    const match = text.match(/\[[\s\S]*\]/);
    let productIds = [];
    if (match) {
      try {
        productIds = JSON.parse(match[0]);
      } catch {
        productIds = [];
      }
    }

    // Only return ids that really exist in our approved catalog (never trust the model).
    const validIds = new Set(products.map((p) => String(p._id)));
    productIds = productIds.filter((id) => validIds.has(String(id))).slice(0, 4);

    const recommended = products.filter((p) => productIds.includes(String(p._id))).map(toProductDTO);
    res.json({ productIds, products: recommended });
  } catch (err) {
    next(err);
  }
}
