# Athenaeum

Local Stremio add-on for the film and TV library in `F:\movies`.

## Setup

```powershell
cd E:\github\athenaeum
copy .env.local.example .env.local
```

Ensure `F:\movies\sync.ps1` or `F:\movies\athenaeum.ps1` has been run so `data/library.json` and `data/stremio/` exist.

## Start the add-on

```powershell
npm run stremio-addon
```

Leave that process running. It listens on port **11471**. Stremio itself keeps port 11470.

## Install in Stremio desktop

Open **Add-ons**, paste each URL, and install:

- `http://127.0.0.1:11471/manifest.json` — movies, series, and genre catalogs
- `http://127.0.0.1:11471/directors/1/manifest.json`
- `http://127.0.0.1:11471/directors/2/manifest.json`
- `http://127.0.0.1:11471/directors/3/manifest.json`

Director catalogs are split across extra installs because Stremio rejects a manifest larger than 8KB. After `sync.ps1`, reinstall or refresh the add-ons if new genres or directors appear.

Discover: pick **Athenaeum Movies**, a genre such as **Drama**, or a director catalog.

## Refresh manifests

```powershell
npm run stremio-manifests
```

`F:\movies\sync.ps1` also runs this after rebuilding `library.json`.

## Environment

| Variable | Default |
|----------|---------|
| `MEDIA_ROOT` | `F:\movies` |
| `METADATA_ROOT` | `E:\github\athenaeum\data` |
| `STREMIO_ADDON_PORT` | `11471` |

## Architecture

- **F:\movies** — media files, sync scripts, rebuild via `athenaeum.ps1`
- **E:\github\athenaeum** — Stremio add-on + generated metadata in `data/`
