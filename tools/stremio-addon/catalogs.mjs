import crypto from "crypto";

export const MAIN_MOVIES_ID = "athenaeum-movies";
export const MAIN_SERIES_ID = "athenaeum-series";
export const MANIFEST_LIMIT = 8192;
export const MANIFEST_TARGET = 7500;

export function slugify(value) {
  const slug = String(value || "")
    .normalize("NFKD")
    .replace(/[^\w]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  if (slug) return slug;
  return crypto.createHash("sha1").update(String(value || "")).digest("hex").slice(0, 10);
}

export function genreCatalogId(type, genre) {
  return `g-${type === "series" ? "s" : "m"}-${slugify(genre)}`;
}

export function directorCatalogId(type, director) {
  return `d-${type === "series" ? "s" : "m"}-${slugify(director)}`;
}

export function catalogByteSize(catalog) {
  return Buffer.byteLength(JSON.stringify(catalog), "utf8");
}

export function manifestByteSize(manifest) {
  return Buffer.byteLength(JSON.stringify(manifest), "utf8");
}

export function versionFromGeneratedAt(generatedAt) {
  const date = generatedAt ? new Date(generatedAt) : new Date();
  if (Number.isNaN(date.getTime())) return "1.0.0";
  const stamp = [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("");
  const time = [
    String(date.getUTCHours()).padStart(2, "0"),
    String(date.getUTCMinutes()).padStart(2, "0"),
    String(date.getUTCSeconds()).padStart(2, "0"),
  ].join("");
  return `1.${Number(stamp)}.${Number(time)}`;
}

export function baseManifest({ id, name, description, version, catalogs }) {
  return {
    id,
    version,
    name,
    description,
    resources: [
      "catalog",
      { name: "meta", types: ["movie", "series"], idPrefixes: ["ath:"] },
      { name: "stream", types: ["movie", "series"], idPrefixes: ["ath:"] },
    ],
    types: ["movie", "series"],
    idPrefixes: ["ath:"],
    catalogs,
  };
}
