import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  MAIN_MOVIES_ID,
  MAIN_SERIES_ID,
  MANIFEST_LIMIT,
  MANIFEST_TARGET,
  baseManifest,
  directorCatalogId,
  genreCatalogId,
  manifestByteSize,
  versionFromGeneratedAt,
} from "./catalogs.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");

loadEnvFile(path.join(REPO_ROOT, ".env.local"));

const METADATA_ROOT = process.env.METADATA_ROOT || "E:\\github\\athenaeum\\data";
const LIBRARY_PATH = path.join(METADATA_ROOT, "library.json");
const OUT_DIR = path.join(METADATA_ROOT, "stremio");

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

function readLibrary() {
  if (!fs.existsSync(LIBRARY_PATH)) {
    throw new Error(`library.json not found at ${LIBRARY_PATH}`);
  }
  const raw = fs.readFileSync(LIBRARY_PATH, "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(raw);
}

function titlesOf(bucket) {
  return bucket?.titles || [];
}

function hasType(titles, type) {
  return titles.some((title) => (type === "series" ? title.type === "tv" : title.type !== "tv"));
}

function genreCatalogs(library) {
  const catalogs = [];
  const genres = Object.keys(library.genres || {}).sort((a, b) => a.localeCompare(b));
  for (const genre of genres) {
    const titles = titlesOf(library.genres[genre]);
    if (hasType(titles, "movie")) {
      catalogs.push({
        type: "movie",
        id: genreCatalogId("movie", genre),
        name: genre,
      });
    }
    if (hasType(titles, "series")) {
      catalogs.push({
        type: "series",
        id: genreCatalogId("series", genre),
        name: `${genre} Series`,
      });
    }
  }
  return catalogs;
}

function directorCatalogs(library) {
  const catalogs = [];
  const directors = Object.keys(library.directors || {}).sort((a, b) => a.localeCompare(b));
  for (const director of directors) {
    const titles = titlesOf(library.directors[director]);
    if (hasType(titles, "movie")) {
      catalogs.push({
        type: "movie",
        id: directorCatalogId("movie", director),
        name: director,
      });
    }
    if (hasType(titles, "series")) {
      catalogs.push({
        type: "series",
        id: directorCatalogId("series", director),
        name: `${director} Series`,
      });
    }
  }
  return catalogs;
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data), "utf8");
}

function assertSize(manifest, label) {
  const size = manifestByteSize(manifest);
  if (size > MANIFEST_LIMIT) {
    throw new Error(`${label} is ${size} bytes; Stremio limit is ${MANIFEST_LIMIT}`);
  }
  return size;
}

function packDirectorManifests(catalogs, version) {
  const chunks = [];
  let current = [];

  const build = (index, list) =>
    baseManifest({
      id: `org.athenaeum.directors.${index}`,
      name: `Athenaeum Directors ${index}`,
      description: "Local titles grouped by director",
      version,
      catalogs: list,
    });

  for (const catalog of catalogs) {
    const trial = [...current, catalog];
    const trialManifest = build(chunks.length + 1, trial);
    if (current.length && manifestByteSize(trialManifest) > MANIFEST_TARGET) {
      chunks.push(current);
      current = [catalog];
    } else {
      current = trial;
    }
  }
  if (current.length) chunks.push(current);

  return chunks.map((list, index) => {
    const manifest = build(index + 1, list);
    assertSize(manifest, `directors/${index + 1}/manifest.json`);
    return manifest;
  });
}

function rmDir(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
}

function main() {
  const library = readLibrary();
  const version = versionFromGeneratedAt(library.generated_at);
  const mainManifest = baseManifest({
    id: "org.athenaeum.local",
    name: "Athenaeum",
    description: "Local movies and series from the Athenaeum library",
    version,
    catalogs: [
      {
        type: "movie",
        id: MAIN_MOVIES_ID,
        name: "Athenaeum Movies",
        extra: [{ name: "search", isRequired: false }],
      },
      {
        type: "series",
        id: MAIN_SERIES_ID,
        name: "Athenaeum Series",
        extra: [{ name: "search", isRequired: false }],
      },
      ...genreCatalogs(library),
    ],
  });
  const mainSize = assertSize(mainManifest, "manifest.json");
  const directorManifests = packDirectorManifests(directorCatalogs(library), version);

  rmDir(OUT_DIR);
  writeJson(path.join(OUT_DIR, "manifest.json"), mainManifest);
  directorManifests.forEach((manifest, index) => {
    writeJson(path.join(OUT_DIR, "directors", String(index + 1), "manifest.json"), manifest);
  });

  const install = {
    generated_at: library.generated_at || null,
    main: "http://127.0.0.1:11471/manifest.json",
    directors: directorManifests.map((_, index) => `http://127.0.0.1:11471/directors/${index + 1}/manifest.json`),
    sizes: {
      main: mainSize,
      directors: directorManifests.map((manifest) => manifestByteSize(manifest)),
    },
  };
  writeJson(path.join(OUT_DIR, "install.json"), install);

  console.log(
    `Wrote Stremio manifests: main ${mainSize} bytes, ${directorManifests.length} director add-on(s)`
  );
  for (const url of [install.main, ...install.directors]) console.log(`  ${url}`);
}

main();
