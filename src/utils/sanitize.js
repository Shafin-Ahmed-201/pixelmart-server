// sanitize.js — tiny helpers that keep user-supplied filter input safe.

// Turns free text into a safe $regex pattern: trims it, caps the length and
// escapes regex metacharacters so input like "(" or ".*" can't throw or cause
// pathological (ReDoS) matching.
export function toSearchPattern(value) {
  const text = String(value ?? "").trim().slice(0, 100);
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
