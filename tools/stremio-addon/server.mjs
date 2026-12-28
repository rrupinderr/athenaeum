import crypto from "crypto";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import {
  MAIN_MOVIES_ID,
  MAIN_SERIES_ID,
  directorCatalogId,
  genreCatalogId,
} from "./catalogs.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const PORT = Number(process.env.STREMIO_ADDON_PORT || 11471);
const HOST = process.env.STREMIO_ADDON_HOST || "127.0.0.1";

loadEnvFile(path.join(REPO_ROOT, ".env.local"));

const MEDIA_ROOT = process.env.MEDIA_ROOT || "F:\\movies";
const METADATA_ROOT = process.env.METADATA_ROOT || "E:\\github\\athenaeum\\data";
const LIBRARY_PATH = path.join(METADATA_ROOT, "library.json");
const STREMIO_DIR = path.join(METADATA_ROOT, "stremio");
const MAIN_MANIFEST_PATH = path.join(STREMIO_DIR, "manifest.json");

const MIME = {
  ".mp4": "video/mp4",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
};

let cache = {
  mtimeMs: 0,
  movies: [],
  series: [],
  byId: new Map(),
  files: new Map(),
  genres: {},
  directors: {},
};

let manifestCache = {
  mainMtime: 0,
  main: null,
  directors: new Map(),
};

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] == null || process.env[key] === "") {
      process.env[key] = value;
    }
  }
}

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    ...extra,
  };
}

function sendJson(res, status, body) {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, corsHeaders({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache",
  }));
  res.end(payload);
}

function sendText(res, status, text) {
  res.writeHead(status, corsHeaders({
    "Content-Type": "text/plain; charset=utf-8",
  }));
  res.end(text);
}

function isUnderRoot(filePath, root) {
  try {
    const full = path.resolve(filePath);
    const rootFull = path.resolve(root);
    const prefix = rootFull.toLowerCase() + path.sep.toLowerCase();
    return (
      full.toLowerCase() === rootFull.toLowerCase() ||
      full.toLowerCase().startsWith(prefix)
    );
  } catch {
    return false;
  }
}

function hashId(value) {
  return crypto.createHash("sha1").update(String(value)).digest("hex").slice(0, 12);
}

function fileToken(filePath) {
  return crypto.createHash("sha1").update(path.resolve(filePath).toLowerCase()).digest("hex");
}

function titleKey(title) {
  return title.id || title.folder_name || title.canonical_path;
}

function collectTitles(library) {
  const map = new Map();
  for (const index of [library.directors, library.genres]) {
    if (!index) continue;
    for (const bucket of Object.values(index)) {
      for (const title of bucket.titles || []) {
        const key = titleKey(title);
        if (key && !map.has(key)) map.set(key, title);
      }
    }
  }
  return [...map.values()];
}

function stremioType(title) {
  return title.type === "tv" ? "series" : "movie";
}

function metaId(title) {
  const kind = stremioType(title);
  if (title.tmdb_id) return `ath:${kind}:${title.tmdb_id}`;
  return `ath:${kind}:local:${hashId(title.folder_name || title.id || title.canonical_path)}`;
}

function parseEpisodeLabel(label, fallbackIndex) {
  const text = String(label || "");
  let match = text.match(/S(\d+)\s*E(\d+)/i);
  if (match) return { season: Number(match[1]), episode: Number(match[2]) };
  match = text.match(/\[(\d+)\s*x\s*(\d+)\]/i) || text.match(/\b(\d+)\s*x\s*(\d+)\b/i);
  if (match) return { season: Number(match[1]), episode: Number(match[2]) };
  return { season: 1, episode: fallbackIndex + 1 };
}

function uniqueEpisodeNumbers(episodes) {
  const used = new Set();
  return episodes.map((ep, index) => {
    let { season, episode } = parseEpisodeLabel(ep.label, index);
    let key = `${season}:${episode}`;
    while (used.has(key)) {
      episode += 1;
      key = `${season}:${episode}`;
    }
    used.add(key);
    return { ...ep, season, episode };
  });
}

function movieParts(title) {
  const parts = [];
  const seen = new Set();
  const add = (label, filePath) => {
    if (!filePath) return;
    const resolved = path.resolve(filePath);
    const key = resolved.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    parts.push({ label: label || path.basename(resolved), path: resolved });
  };
  add(title.title, title.video_path);
  for (const part of title.parts || []) add(part.label, part.path);
  return parts;
}

function preview(title, id) {
  const item = {
    id,
    type: stremioType(title),
    name: title.title || title.folder_name || "Untitled",
  };
  if (title.poster) item.poster = title.poster;
  if (title.year) item.releaseInfo = String(title.year);
  if (title.overview) item.description = title.overview;
  if (title.genres?.length) item.genres = title.genres;
  if (title.vote_average) item.imdbRating = String(title.vote_average);
  return item;
}

function registerFile(filePath) {
  if (!filePath || !isUnderRoot(filePath, MEDIA_ROOT)) return null;
  const resolved = path.resolve(filePath);
  const token = fileToken(resolved);
  cache.files.set(token, resolved);
  return token;
}

function fileUrl(filePath) {
  const token = registerFile(filePath);
  if (!token) return null;
  return `http://${HOST}:${PORT}/file/${token}`;
}

function rebuildIndex(library) {
  const movies = [];
  const series = [];
  const byId = new Map();
  cache.files = new Map();

  for (const title of collectTitles(library)) {
    const id = metaId(title);
    if (byId.has(id)) continue;

    if (title.type === "tv") {
      const episodes = uniqueEpisodeNumbers(title.episodes || []);
      const videos = episodes.map((ep) => {
        registerFile(ep.path);
        return {
          id: `${id}:${ep.season}:${ep.episode}`,
          title: ep.label || `S${String(ep.season).padStart(2, "0")}E${String(ep.episode).padStart(2, "0")}`,
          season: ep.season,
          episode: ep.episode,
          released: title.year ? `${title.year}-01-01T00:00:00.000Z` : undefined,
        };
      });
      const meta = {
        ...preview(title, id),
        videos,
      };
      const record = { title, id, type: "series", meta, episodes };
      series.push(record);
      byId.set(id, record);
      for (const video of videos) byId.set(video.id, record);
    } else {
      const parts = movieParts(title);
      for (const part of parts) registerFile(part.path);
      const meta = preview(title, id);
      const record = { title, id, type: "movie", meta, parts };
      movies.push(record);
      byId.set(id, record);
    }
  }

  movies.sort((a, b) => a.meta.name.localeCompare(b.meta.name));
  series.sort((a, b) => a.meta.name.localeCompare(b.meta.name));
  cache.movies = movies;
  cache.series = series;
  cache.byId = byId;
  cache.genres = library.genres || {};
  cache.directors = library.directors || {};
}

function loadLibraryIndex() {
  if (!fs.existsSync(LIBRARY_PATH)) {
    throw new Error(`library.json not found at ${LIBRARY_PATH}`);
  }
  const stat = fs.statSync(LIBRARY_PATH);
  if (cache.mtimeMs === stat.mtimeMs && cache.byId.size) return cache;
  const raw = fs.readFileSync(LIBRARY_PATH, "utf8").replace(/^\uFEFF/, "");
  const library = JSON.parse(raw);
  rebuildIndex(library);
  cache.mtimeMs = stat.mtimeMs;
  return cache;
}

function readManifestFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  return {
    mtimeMs: stat.mtimeMs,
    body: fs.readFileSync(filePath, "utf8"),
  };
}

function loadMainManifest() {
  const loaded = readManifestFile(MAIN_MANIFEST_PATH);
  if (!loaded) {
    throw new Error(`manifest.json not found at ${MAIN_MANIFEST_PATH}. Run npm run stremio-manifests.`);
  }
  if (manifestCache.main && manifestCache.mainMtime === loaded.mtimeMs) {
    return manifestCache.main;
  }
  manifestCache.main = loaded.body;
  manifestCache.mainMtime = loaded.mtimeMs;
  return manifestCache.main;
}

function loadDirectorManifest(chunk) {
  const filePath = path.join(STREMIO_DIR, "directors", String(chunk), "manifest.json");
  const loaded = readManifestFile(filePath);
  if (!loaded) return null;
  const cached = manifestCache.directors.get(chunk);
  if (cached && cached.mtimeMs === loaded.mtimeMs) return cached.body;
  manifestCache.directors.set(chunk, loaded);
  return loaded.body;
}

function listDirectorInstalls() {
  const dir = path.join(STREMIO_DIR, "directors");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => /^\d+$/.test(name))
    .sort((a, b) => Number(a) - Number(b))
    .map((name) => `http://${HOST}:${PORT}/directors/${name}/manifest.json`);
}

function matchesSearch(record, query) {
  if (!query) return true;
  const q = query.toLowerCase();
  const hay = [
    record.meta.name,
    record.title.folder_name,
    record.title.match_title,
    ...(record.title.directors || []),
    ...(record.title.genres || []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function parseExtra(extra) {
  const out = {};
  if (!extra) return out;
  for (const part of extra.split("&")) {
    const eq = part.indexOf("=");
    if (eq === -1) {
      out[decodeURIComponent(part)] = "";
    } else {
      out[decodeURIComponent(part.slice(0, eq))] = decodeURIComponent(part.slice(eq + 1));
    }
  }
  return out;
}

function recordsForType(type) {
  const index = loadLibraryIndex();
  return type === "series" ? index.series : index.movies;
}

function recordsFromBucket(bucket, type) {
  const index = loadLibraryIndex();
  const keys = new Set((bucket?.titles || []).map(titleKey));
  return recordsForType(type).filter((record) => keys.has(titleKey(record.title)));
}

function findNamedBucket(index, catalogId, type) {
  for (const name of Object.keys(index || {})) {
    if (genreCatalogId(type, name) === catalogId || directorCatalogId(type, name) === catalogId) {
      return index[name];
    }
  }
  return null;
}

function handleCatalog(type, catalogId, extra) {
  const index = loadLibraryIndex();
  let list;
  if (catalogId === MAIN_MOVIES_ID && type === "movie") {
    list = index.movies;
  } else if (catalogId === MAIN_SERIES_ID && type === "series") {
    list = index.series;
  } else {
    const genreBucket = findNamedBucket(index.genres, catalogId, type);
    const directorBucket = genreBucket ? null : findNamedBucket(index.directors, catalogId, type);
    const bucket = genreBucket || directorBucket;
    if (!bucket) return { metas: [] };
    list = recordsFromBucket(bucket, type);
  }
  const query = extra.search || "";
  return {
    metas: list.filter((record) => matchesSearch(record, query)).map((record) => record.meta),
  };
}

function handleMeta(type, id) {
  const index = loadLibraryIndex();
  const record = index.byId.get(id);
  if (!record || record.type !== type || record.id !== id) return { meta: null };
  return { meta: record.meta };
}

function streamEntry(name, filePath) {
  const url = fileUrl(filePath);
  if (!url) return null;
  return {
    name: "Athenaeum",
    title: name,
    url,
  };
}

function handleStream(type, videoId) {
  const index = loadLibraryIndex();
  const record = index.byId.get(videoId);
  if (!record || record.type !== type) return { streams: [] };

  if (type === "movie") {
    const streams = [];
    for (const part of record.parts) {
      const entry = streamEntry(part.label, part.path);
      if (entry) streams.push(entry);
    }
    return { streams };
  }

  const episode = (record.episodes || []).find(
    (ep) => `${record.id}:${ep.season}:${ep.episode}` === videoId
  );
  if (!episode) return { streams: [] };
  const entry = streamEntry(episode.label || record.meta.name, episode.path);
  return { streams: entry ? [entry] : [] };
}

function parseRange(rangeHeader, size) {
  if (!rangeHeader) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return null;
  let start = match[1] === "" ? null : Number(match[1]);
  let end = match[2] === "" ? null : Number(match[2]);
  if (start == null && end == null) return null;
  if (start == null) {
    const suffix = end;
    start = Math.max(size - suffix, 0);
    end = size - 1;
  } else if (end == null || end >= size) {
    end = size - 1;
  }
  if (start > end || start >= size) return { unsatisfiable: true };
  return { start, end };
}

function serveFile(req, res, token) {
  loadLibraryIndex();
  const filePath = cache.files.get(token);
  if (!filePath) {
    sendText(res, 404, "Not found");
    return;
  }
  if (!isUnderRoot(filePath, MEDIA_ROOT)) {
    sendText(res, 403, "Forbidden");
    return;
  }
  if (!fs.existsSync(filePath)) {
    sendText(res, 404, "File missing");
    return;
  }

  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";
  const range = parseRange(req.headers.range, stat.size);

  if (range?.unsatisfiable) {
    res.writeHead(416, corsHeaders({
      "Content-Range": `bytes */${stat.size}`,
    }));
    res.end();
    return;
  }

  const start = range ? range.start : 0;
  const end = range ? range.end : stat.size - 1;
  const chunkSize = end - start + 1;
  const headers = corsHeaders({
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Content-Length": chunkSize,
    "Cache-Control": "no-cache",
  });
  if (range) headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;

  res.writeHead(range ? 206 : 200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(filePath, { start, end }).pipe(res);
}

function handleAddonResource(req, res, pathname) {
  const addonMatch = pathname.match(
    /^\/(catalog|meta|stream)\/(movie|series)\/(.+)\.json$/
  );
  if (!addonMatch) return false;

  const resource = addonMatch[1];
  const type = addonMatch[2];
  const rest = addonMatch[3];
  const slash = rest.indexOf("/");
  const id = slash === -1 ? rest : rest.slice(0, slash);
  const extra = parseExtra(slash === -1 ? "" : rest.slice(slash + 1));

  try {
    if (resource === "catalog") {
      sendJson(res, 200, handleCatalog(type, id, extra));
      return true;
    }
    if (resource === "meta") {
      sendJson(res, 200, handleMeta(type, id));
      return true;
    }
    sendJson(res, 200, handleStream(type, id));
    return true;
  } catch (err) {
    sendJson(res, 500, { err: err.message || String(err) });
    return true;
  }
}

function route(req, res) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendText(res, 405, "Method not allowed");
    return;
  }

  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === "/") {
    try {
      sendJson(res, 200, {
        name: "Athenaeum",
        install: `http://${HOST}:${PORT}/manifest.json`,
        directors: listDirectorInstalls(),
      });
    } catch (err) {
      sendJson(res, 500, { err: err.message || String(err) });
    }
    return;
  }

  if (pathname === "/manifest.json") {
    try {
      sendJson(res, 200, loadMainManifest());
    } catch (err) {
      sendJson(res, 500, { err: err.message || String(err) });
    }
    return;
  }

  const directorManifest = pathname.match(/^\/directors\/(\d+)\/manifest\.json$/);
  if (directorManifest) {
    const body = loadDirectorManifest(directorManifest[1]);
    if (!body) {
      sendText(res, 404, "Not found");
      return;
    }
    sendJson(res, 200, body);
    return;
  }

  const fileMatch = pathname.match(/^\/file\/([a-f0-9]{40})$/i);
  if (fileMatch) {
    serveFile(req, res, fileMatch[1].toLowerCase());
    return;
  }

  if (handleAddonResource(req, res, pathname)) return;

  const nested = pathname.match(/^\/directors\/\d+(\/(?:catalog|meta|stream)\/.+)$/);
  if (nested && handleAddonResource(req, res, nested[1])) return;

  sendText(res, 404, "Not found");
}

const server = http.createServer(route);
server.listen(PORT, HOST, () => {
  try {
    const index = loadLibraryIndex();
    const directors = listDirectorInstalls();
    console.log(
      `Athenaeum Stremio add-on http://${HOST}:${PORT}/manifest.json ` +
        `(${index.movies.length} movies, ${index.series.length} series, ${directors.length} director add-on(s))`
    );
    for (const url of directors) console.log(`  ${url}`);
  } catch (err) {
    console.error(err.message || err);
    console.log(`Athenaeum Stremio add-on http://${HOST}:${PORT}/manifest.json`);
  }
});
