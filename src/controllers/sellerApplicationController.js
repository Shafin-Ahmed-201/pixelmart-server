// sellerApplicationController.js — pending → approved (auto role seller) / rejected.
import { ObjectId } from "mongodb";
import * as appModel from "../models/sellerApplication.model.js";
import { getDb } from "../config/db.js";

// POST /api/seller-applications — a logged-in buyer applies to become a seller.
export async function apply(req, res, next) {
  try {
    const { storeName, storeDescription, website } = req.body;
    if (typeof storeName !== "string" || typeof storeDescription !== "string" || !storeName.trim() || !storeDescription.trim()) {
      return res.status(400).json({ message: "storeName and storeDescription are required" });
    }
    if (website !== undefined && typeof website !== "string") {
      return res.status(400).json({ message: "website must be a string" });
    }
    // One live application per user keeps the flow simple to reason about.
    const existing = await appModel.findByApplicant(req.user.id);
    if (existing && existing.status === "pending") {
      return res.status(409).json({ message: "You already have a pending application" });
    }
    if (existing && existing.status === "approved" && req.user.role === "seller") {
      return res.status(409).json({ message: "You are already a seller" });
    }

    const doc = {
      userId: req.user.id,
      name: req.user.name,
      email: req.user.email,
      storeName,
      storeDescription,
      website: website || "",
      status: "pending",
      rejectionReason: "",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await appModel.create(doc);
    res.status(201).json({ application: { ...doc, id: String(result.insertedId) } });
  } catch (err) {
    next(err);
  }
}

// GET /api/seller-applications/me — the current user's application (for status display).
export async function getMine(req, res, next) {
  try {
    const application = await appModel.findByApplicant(req.user.id);
    res.json({ application: application ? appModel.toDTO(application) : null });
  } catch (err) {
    next(err);
  }
}

// GET /api/seller-applications — admin list with ?status= and pagination.
export async function listAll(req, res, next) {
  try {
    const { status, page, limit } = req.query;
    const result = await appModel.listAll(status, page, limit);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

// PATCH /api/seller-applications/:id — admin approves (role → seller) or rejects (reason required).
export async function decide(req, res, next) {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ message: "Invalid application id" });
    const application = await appModel.findById(req.params.id);
    if (!application) return res.status(404).json({ message: "Application not found" });

    const { status, rejectionReason } = req.body;
    if (!["approved", "rejected"].includes(status)) {
      return res.status(400).json({ message: "status must be approved or rejected" });
    }
    if (status === "rejected" && (typeof rejectionReason !== "string" || !rejectionReason.trim())) {
      return res.status(400).json({ message: "A rejection reason is required" });
    }

    const reason = status === "rejected" ? rejectionReason.trim() : "";
    await appModel.update(application.id, {
      status,
      rejectionReason: reason,
      updatedAt: new Date(),
      reviewedAt: new Date(),
    });

    // Approval automatically promotes the account to seller (role change happens server-side only).
    if (status === "approved") {
      if (ObjectId.isValid(application.userId)) {
        await getDb().collection("user").updateOne(
          { _id: new ObjectId(application.userId) },
          { $set: { role: "seller" } }
        );
      }
    }

    res.json({ application: appModel.toDTO({ ...application, status, rejectionReason: reason }) });
  } catch (err) {
    next(err);
  }
}
