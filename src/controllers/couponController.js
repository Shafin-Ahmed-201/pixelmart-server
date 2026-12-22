// couponController.js — admin CRUD + checkout validation.
// Coupons are stored as an embedded array in the single `settings` doc (keeps 6 collections).
import * as couponModel from "../models/coupon.model.js";

// Shared by /api/coupons/validate and the Stripe checkout controller so both
// apply exactly the same rules (server-side re-validation at checkout).
export async function checkCoupon(code, subtotal, buyerId) {
  const coupons = await couponModel.getCoupons();
  const coupon = coupons.find((c) => c.code === String(code || "").toUpperCase().trim());
  if (!coupon) return { valid: false, message: "Coupon not found", discount: 0 };
  if (!coupon.isActive) return { valid: false, message: "Coupon is inactive", discount: 0 };
  if (coupon.expiresAt && new Date(coupon.expiresAt) < new Date()) {
    return { valid: false, message: "Coupon has expired", discount: 0 };
  }
  if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
    return { valid: false, message: "Coupon usage limit reached", discount: 0 };
  }
  if ((coupon.usedBy || []).includes(buyerId)) {
    return { valid: false, message: "You already used this coupon", discount: 0 };
  }

  let discount = 0;
  if (coupon.discountType === "percentage") {
    discount = (subtotal * Number(coupon.discountValue)) / 100;
  } else {
    discount = Number(coupon.discountValue);
  }
  discount = Math.min(Math.round(discount * 100) / 100, subtotal); // never discount below zero
  return { valid: true, message: "Coupon applied", discount, coupon };
}

// POST /api/coupons/validate — quick feedback in the checkout coupon input box.
export async function validateCoupon(req, res, next) {
  try {
    const { code, subtotal = 0 } = req.body;
    const amount = Number(subtotal);
    const safeSubtotal = Number.isFinite(amount) && amount > 0 ? amount : 0;
    const result = await checkCoupon(code, safeSubtotal, req.user?.id);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

// GET /api/coupons — admin list.
export async function listCoupons(req, res, next) {
  try {
    res.json({ coupons: await couponModel.getCoupons() });
  } catch (err) {
    next(err);
  }
}

function normalizeBody(body) {
  const code = String(body.code || "").toUpperCase().trim();
  if (!code) return { error: "Code is required" };
  if (!["percentage", "fixed"].includes(body.discountType)) return { error: "discountType must be percentage or fixed" };
  const value = Number(body.discountValue);
  if (!value || value <= 0) return { error: "discountValue must be a positive number" };
  if (body.discountType === "percentage" && value > 100) return { error: "Percentage cannot exceed 100" };
  return {
    coupon: {
      code,
      discountType: body.discountType,
      discountValue: value,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      usageLimit: body.usageLimit ? Number(body.usageLimit) : null,
      isActive: body.isActive !== false,
    },
  };
}

// POST /api/coupons — admin creates a coupon (code must be unique).
export async function createCoupon(req, res, next) {
  try {
    const { error, coupon } = normalizeBody(req.body);
    if (error) return res.status(400).json({ message: error });

    const coupons = await couponModel.getCoupons();
    if (coupons.some((c) => c.code === coupon.code)) {
      return res.status(409).json({ message: "Coupon code already exists" });
    }
    const doc = { ...coupon, usedCount: 0, usedBy: [], createdAt: new Date() };
    await couponModel.saveCoupons([...coupons, doc]);
    res.status(201).json({ coupon: doc });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/coupons/:code — admin edits a coupon (usage counters are untouched).
export async function updateCoupon(req, res, next) {
  try {
    const coupons = await couponModel.getCoupons();
    const index = coupons.findIndex((c) => c.code === req.params.code.toUpperCase());
    if (index === -1) return res.status(404).json({ message: "Coupon not found" });

    const { error, coupon } = normalizeBody({ ...coupons[index], ...req.body, code: coupons[index].code });
    if (error) return res.status(400).json({ message: error });

    coupons[index] = { ...coupons[index], ...coupon };
    await couponModel.saveCoupons(coupons);
    res.json({ coupon: coupons[index] });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/coupons/:code — admin removes a coupon.
export async function deleteCoupon(req, res, next) {
  try {
    const coupons = await couponModel.getCoupons();
    const next_ = coupons.filter((c) => c.code !== req.params.code.toUpperCase());
    if (next_.length === coupons.length) return res.status(404).json({ message: "Coupon not found" });
    await couponModel.saveCoupons(next_);
    res.json({ message: "Coupon deleted" });
  } catch (err) {
    next(err);
  }
}
