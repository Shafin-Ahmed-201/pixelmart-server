// aiController.js — AI product recommendations via the Gemini REST API (plain fetch).
import { getDb } from "../config/db.js";
import { toProductDTO } from "../models/product.model.js";

const MODEL = process.env.GEMINI_AI_MODEL || "gemma-4-26b-a4b-it";

// POST /api/ai/recommend — { query: "something for video editing" }
// Flow: fetch a lightweight list of approved products → ask the AI which fit → return those ids.
export async function recommend(req, res, next) {
  try {
    const query = String(req.body.query || "").trim().slice(0, 500);
    if (!query) return res.status(400).json({ message: "query is required" });
    if (!process.env.GEMINI_API_KEY) return res.status(500).json({ message: "AI is not configured" });

    // Lightweight catalog of approved products — keeps the prompt small and cheap.
    const products = await getDb()
      .collection("product")
      .find({ status: "approved" })
      .project({ name: 1, category: 1, price: 1, discountPercent: 1, tags: 1, description: 1, thumbnail: 1 })
      .limit(60)
      .toArray();

    if (!products.length) return res.json({ productIds: [], products: [], reasons: {} });

    const catalog = products
      .map((p) => {
        const desc = String(p.description || "").slice(0, 80);
        const tags = Array.isArray(p.tags) ? p.tags.join(", ") : "";
        return `${String(p._id)} | ${p.name} | ${p.category} | $${p.price} | tags: ${tags} | ${desc}`;
      })
      .join("\n");

    const prompt = `You are a product recommender for PixelMart, a digital product marketplace.
User query: "${query}"

Choose at most 4 products from this catalog that best match the query.
Only reply with a JSON array of objects with an "id" and a short "reason" (one helpful sentence
explaining why this product fits the query), for example:
[{"id":"id1","reason":"Matches your request because ..."}]
If nothing matches, reply with [].

Catalog (id | name | category | price | tags | short description):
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
    let picks = [];
    if (match) {
      try {
        picks = JSON.parse(match[0]);
      } catch {
        picks = [];
      }
    }
    // Normalise: accept both ["id1"] and [{"id":"id1","reason":"..."}] shapes.
    picks = picks
      .map((item) =>
        typeof item === "string"
          ? { id: item, reason: "" }
          : { id: String(item?.id || ""), reason: String(item?.reason || "").slice(0, 200) }
      )
      .filter((item) => item.id)
      .slice(0, 4);

    // Only return ids that really exist in our approved catalog (never trust the model).
    const validIds = new Set(products.map((p) => String(p._id)));
    picks = picks.filter((item) => validIds.has(item.id));

    const recommended = picks
      .map((item) => {
        const doc = products.find((p) => String(p._id) === item.id);
        return { ...toProductDTO(doc), reason: item.reason };
      });

    res.json({ products: recommended, reasons: Object.fromEntries(recommended.map((p) => [p.id, p.reason])) });
  } catch (err) {
    next(err);
  }
}
