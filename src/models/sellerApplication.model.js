// sellerApplication.model.js — status: pending | approved | rejected.
import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";

const applications = () => getDb().collection("sellerApplication");

export function toDTO(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

export function findByApplicant(userId) {
  return applications().findOne({ userId });
}

export function create(doc) {
  return applications().insertOne(doc);
}

export async function findById(id) {
  if (!ObjectId.isValid(id)) return null;
  const doc = await applications().findOne({ _id: new ObjectId(id) });
  return doc ? { ...doc, id: String(doc._id) } : null;
}

export function update(id, patch) {
  return applications().updateOne({ _id: new ObjectId(id) }, { $set: patch });
}

export async function listAll(status, page = 1, limit = 10) {
  const query = status ? { status } : {};
  const pageSize = Math.min(Number(limit) || 10, 50);
  const currentPage = Math.max(Number(page) || 1, 1);
  const [items, totalCount] = await Promise.all([
    applications().find(query).sort({ createdAt: -1 }).skip((currentPage - 1) * pageSize).limit(pageSize).toArray(),
    applications().countDocuments(query),
  ]);
  return {
    applications: items.map(toDTO),
    totalCount,
    currentPage,
    totalPages: Math.max(Math.ceil(totalCount / pageSize), 1),
    pageSize,
  };
}
