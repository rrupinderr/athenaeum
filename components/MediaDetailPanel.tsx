"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { MediaTitle, SubtitleInfo } from "@/types/library";
import { isMultiPartMovie, playPathForTitle } from "@/lib/collection";
import { buildLetterboxdUrl, buildTmdbUrl, openExternal } from "@/lib/external-links";
import { isTvSeries, seriesProgress } from "@/lib/series";
import { buildWebSearchUrl } from "@/lib/web-search";
import { deleteMedia, explorePath, playPath, useLibrary } from "./LibraryProvider";
import { useMediaDetail, type MediaDetailSelection } from "./MediaDetailContext";
import type { FilmographyItem } from "@/types/library";
import { resolveFilmographyStateId } from "@/lib/tmdb-match";
import { SubtitleModal } from "./SubtitleModal";
import { useCastDiscover } from "./useCastDiscover";
import { useDirectorNavigation } from "./useDirectorNavigation";
import { useTmdbCredits } from "./useTmdbCredits";

function normalizeSubs(sub?: SubtitleInfo): SubtitleInfo {
  if (!sub) {
    return { has_local: false, has_embedded: false, files: [], languages: [], embedded_languages: [], source: "none" };
  }
  const hasLocal = sub.has_local ?? false;
  const hasEmbedded = sub.has_embedded ?? false;
  let source = sub.source;
  if (!source) {
    if (hasLocal && hasEmbedded) source = "both";
    else if (hasLocal) source = "external";
    else if (hasEmbedded) source = "embedded";
    else source = "none";
  }
  return {
    has_local: hasLocal,
    has_embedded: hasEmbedded,
    files: sub.files || [],
    languages: sub.languages || [],
    embedded_languages: sub.embedded_languages || [],
    source,
  };
}

function DetailPanelChrome({
  selection,
  onClose,
}: {
  selection: MediaDetailSelection;
  onClose?: () => void;
}) {
  const body =
    selection.kind === "library" ? (
      <LibraryPanelBody title={selection.title} onClose={onClose} />
    ) : (
      <MissingPanelBody item={selection.item} onClose={onClose} />
    );

  return (
    <>
      <aside
        className="media-detail-panel custom-scrollbar shrink-0 hidden lg:flex flex-col border-l border-[var(--border)] bg-[rgba(13,21,38,0.75)]"
        aria-label="Title details"
      >
        {body}
      </aside>
      <button
        type="button"
        className="fixed inset-0 z-[60] bg-black/50 lg:hidden"
        aria-label="Close details"
        onClick={() => onClose?.()}
      />
      <aside
        className="media-detail-panel media-detail-panel-drawer custom-scrollbar fixed inset-y-0 right-0 z-[70] flex lg:hidden flex-col w-[min(100vw,22rem)] shadow-2xl"
        aria-label="Title details"
      >
        {body}
      </aside>
    </>
  );
}

export function MediaDetailPanel() {
  const ctx = useMediaDetail();
  const selection = ctx?.activeSelection ?? null;
  if (!selection) return null;
  return <DetailPanelChrome selection={selection} onClose={ctx?.closeDetail} />;
}

function LibraryPanelBody({
  title,
  onClose,
}: {
  title: MediaTitle;
  onClose?: () => void;
}) {
  const router = useRouter();
  const { onDirectorClick } = useDirectorNavigation();
  const { onCastClick } = useCastDiscover();
  const {
    watched,
    favorites,
    toggleWatched,
    toggleFavorite,
    subtitleOverrides,
    setSubtitleOverride,
    refreshLibrary,
    toast,
  } = useLibrary();

  const [subtitleOpen, setSubtitleOpen] = useState(false);
  const credits = useTmdbCredits(title.tmdb_id ?? 0, title.type, !!title.tmdb_id);

  const tv = isTvSeries(title);
  const progress = tv ? seriesProgress(title, watched, favorites) : null;
  const isWatched = tv ? progress!.allWatched : watched.has(title.id);
  const isFav = tv ? progress!.anyFavorite : favorites.has(title.id);
  const patchedSubs = (() => {
    const base = normalizeSubs(title.subtitles);
    const patch = subtitleOverrides[title.id];
    if (!patch) return base;
    const hasLocal = base.has_local || patch.has_local;
    const hasEmbedded = base.has_embedded || patch.has_embedded;
    let source: SubtitleInfo["source"] = "none";
    if (hasLocal && hasEmbedded) source = "both";
    else if (hasLocal) source = "external";
    else if (hasEmbedded) source = "embedded";
    return {
      has_local: hasLocal,
      has_embedded: hasEmbedded,
      files: patch.files.length ? patch.files : base.files,
      languages: patch.languages.length ? patch.languages : base.languages,
      embedded_languages: base.embedded_languages?.length ? base.embedded_languages : patch.embedded_languages,
      source,
    };
  })();

  const directors = useMemo(() => {
    if (title.directors?.length) return title.directors;
    return credits?.directors ?? [];
  }, [title.directors, credits?.directors]);

  const videoPath =
    title.video_path ||
    title.parts?.[0]?.path ||
    title.episodes?.[0]?.path ||
    title.canonical_path ||
    "";

  async function handlePlay() {
    if (isMultiPartMovie(title)) {
      router.push(`/movies/${encodeURIComponent(title.id)}`);
      return;
    }
    const path = playPathForTitle(title);
    if (!path) {
      toast("No video file found", "err");
      return;
    }
    const r = await playPath(path);
    if (r.ok) toast("Opening in VLC…");
    else toast(r.error || "Playback failed", "err");
  }

  async function handleDelete() {
    const label = title.match_title || title.title;
    const msg = tv
      ? `Delete "${label}" and its entire TV folder from disk? This cannot be undone.`
      : `Delete "${label}" and its folder from disk? This cannot be undone.`;
    if (!window.confirm(msg)) return;
    const episodePaths = title.episodes?.map((e) => e.path) || title.parts?.map((p) => p.path) || [];
    const r = await deleteMedia(title.id, episodePaths);
    if (!r.ok) {
      toast(r.error || "Delete failed", "err");
      return;
    }
    toast("Deleted from library");
    onClose?.();
    if (tv) router.push("/directors");
    await refreshLibrary();
  }

  return (
    <div className="flex flex-col h-full max-h-[calc(100vh-56px)] sticky top-14 w-80 xl:w-96">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border)] shrink-0">
        <span className="text-[0.65rem] uppercase tracking-wide text-[var(--muted)]">Details</span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-[var(--muted)] hover:text-[var(--text)] px-2 py-1 rounded border border-[var(--border)]"
          >
            Close
          </button>
        )}
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        <div key={title.id} className="media-detail-panel-content media-detail-panel-inner">
          <div className="flex gap-3">
            <div className="w-24 shrink-0 rounded-lg overflow-hidden border border-[var(--border)] aspect-[2/3] bg-[var(--surface2)]">
              {title.poster ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={title.poster} alt="" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-2xl opacity-30">
                  {tv ? "📺" : "🎬"}
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold leading-snug">{title.title}</h2>
              <p className="text-xs text-[var(--muted)] mt-1 flex flex-wrap items-center gap-1.5">
                <span>{title.year || "—"}</span>
                {tv ? (
                  <span className="chip-tv">TV</span>
                ) : (
                  <span className="text-[0.65rem] uppercase tracking-wide opacity-70">Film</span>
                )}
                {title.vote_average != null && <span>· ★ {title.vote_average.toFixed(1)}</span>}
              </p>
            </div>
          </div>

          {title.genres?.length > 0 && (
            <p className="text-xs text-[var(--muted)] mt-3">{title.genres.slice(0, 6).join(" · ")}</p>
          )}

          {directors.length > 0 && (
            <p className="text-xs mt-3 leading-relaxed">
              <span className="text-[var(--muted)] uppercase tracking-wide text-[0.6rem]">Director · </span>
              {directors.map((name, i) => (
                <span key={name}>
                  {i > 0 && ", "}
                  <button
                    type="button"
                    className="text-[var(--accent2-bright)] hover:underline"
                    onClick={() => onDirectorClick(name)}
                  >
                    {name}
                  </button>
                </span>
              ))}
            </p>
          )}

          {title.overview?.trim() && (
            <p className="text-sm text-[var(--muted)] mt-3 leading-relaxed">{title.overview}</p>
          )}

          {credits?.cast && credits.cast.length > 0 && (
            <p className="text-xs mt-3 leading-relaxed">
              <span className="text-[var(--muted)] uppercase tracking-wide text-[0.6rem]">Cast · </span>
              {credits.cast.slice(0, 12).map((name, i) => (
                <span key={`${name}-${i}`}>
                  {i > 0 && ", "}
                  <button
                    type="button"
                    className="text-[var(--text)]/85 hover:underline"
                    onClick={() => onCastClick(name)}
                  >
                    {name}
                  </button>
                </span>
              ))}
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            {tv ? (
              <Link
                href={`/tv/${encodeURIComponent(title.id)}`}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--accent)] text-white hover:opacity-90"
              >
                Open series
              </Link>
            ) : (
              <button
                type="button"
                onClick={handlePlay}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--accent)] text-white hover:opacity-90"
              >
                {isMultiPartMovie(title) ? "Open collection" : "Play in VLC"}
              </button>
            )}
            {!tv && (
              <>
                <button
                  type="button"
                  onClick={() => toggleWatched(title.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs border ${
                    isWatched
                      ? "border-[var(--owned)] text-[var(--owned)]"
                      : "border-[var(--border)] text-[var(--muted)]"
                  }`}
                >
                  {isWatched ? "Watched" : "Mark watched"}
                </button>
                <button
                  type="button"
                  onClick={() => toggleFavorite(title.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs border ${
                    isFav ? "border-[var(--fav)] text-[var(--fav)]" : "border-[var(--border)] text-[var(--muted)]"
                  }`}
                >
                  {isFav ? "Favorited" : "Favorite"}
                </button>
              </>
            )}
            {!tv && (
              <button
                type="button"
                onClick={() => setSubtitleOpen(true)}
                className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
              >
                Subtitles
              </button>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--border)] flex flex-wrap gap-2">
            {title.tmdb_id != null && (
              <button
                type="button"
                className="px-2.5 py-1 rounded-full text-[0.65rem] font-semibold border border-[var(--border)] text-[var(--muted)] hover:border-[var(--accent2-bright)] hover:text-[var(--text)]"
                onClick={() => openExternal(buildTmdbUrl(title.type, title.tmdb_id!))}
              >
                TMDB
              </button>
            )}
            <button
              type="button"
              className="px-2.5 py-1 rounded-full text-[0.65rem] font-semibold border border-[var(--border)] text-[var(--muted)] hover:border-[var(--accent2-bright)] hover:text-[var(--text)]"
              onClick={() => openExternal(buildLetterboxdUrl(title.title, title.year, title.type))}
            >
              Letterboxd
            </button>
            <button
              type="button"
              className="px-2.5 py-1 rounded-full text-[0.65rem] font-semibold border border-[var(--border)] text-[var(--muted)] hover:border-[var(--accent2-bright)] hover:text-[var(--text)]"
              onClick={() => openExternal(buildWebSearchUrl(title.title, title.year, title.type))}
            >
              1337x
            </button>
            {title.canonical_path && (
              <button
                type="button"
                className="px-2.5 py-1 rounded-full text-[0.65rem] font-semibold border border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
                onClick={() => explorePath(title.canonical_path)}
              >
                Folder
              </button>
            )}
            <button
              type="button"
              className="px-2.5 py-1 rounded-full text-[0.65rem] font-semibold border border-red-900/50 text-red-300 hover:bg-red-950/40"
              onClick={handleDelete}
            >
              Delete
            </button>
          </div>
        </div>
      </div>

      {subtitleOpen && (
        <SubtitleModal
          title={title.title}
          titleId={title.id}
          videoPath={videoPath}
          subtitles={patchedSubs}
          onClose={() => setSubtitleOpen(false)}
          onDownloaded={(info, destPath) => {
            setSubtitleOverride(title.id, info);
            toast(`Saved: ${destPath.split("\\").pop() || "subtitle"}`);
          }}
        />
      )}
    </div>
  );
}

function MissingPanelBody({
  item,
  onClose,
}: {
  item: FilmographyItem;
  onClose?: () => void;
}) {
  const { onDirectorClick } = useDirectorNavigation();
  const { onCastClick } = useCastDiscover();
  const { watched, favorites, toggleWatched, toggleFavorite, toast } = useLibrary();
  const stateId = resolveFilmographyStateId(item);
  const isWatched = watched.has(stateId);
  const isFav = favorites.has(stateId);
  const credits = useTmdbCredits(item.tmdb_id, "movie", true);

  const directors = useMemo(() => credits?.directors ?? [], [credits?.directors]);

  async function handlePrimary() {
    if (item.in_library && item.video_path) {
      const r = await playPath(item.video_path);
      if (r.ok) toast("Opening in VLC…");
      else toast(r.error || "Playback failed", "err");
      return;
    }
    openExternal(buildWebSearchUrl(item.title, item.year, "movie"));
  }

  return (
    <div className="flex flex-col h-full max-h-[calc(100vh-56px)] sticky top-14 w-80 xl:w-96">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border)] shrink-0">
        <span className="text-[0.65rem] uppercase tracking-wide text-[var(--muted)]">Details</span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-[var(--muted)] hover:text-[var(--text)] px-2 py-1 rounded border border-[var(--border)]"
          >
            Close
          </button>
        )}
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        <div key={item.tmdb_id} className="media-detail-panel-content media-detail-panel-inner">
          <span
            className={`inline-block mb-3 badge-pill text-[0.65rem] ${
              item.in_library ? "badge-watched" : "badge-cc-none"
            }`}
          >
            {item.in_library ? "In library" : "Not in library"}
          </span>
          <div className="flex gap-3">
            <div className="w-24 shrink-0 rounded-lg overflow-hidden border border-[var(--border)] aspect-[2/3] bg-[var(--surface2)]">
              {item.poster ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.poster} alt="" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-2xl opacity-30">🎬</div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold leading-snug">{item.title}</h2>
              <p className="text-xs text-[var(--muted)] mt-1">{item.year || "—"}</p>
            </div>
          </div>

          {directors.length > 0 && (
            <p className="text-xs mt-3 leading-relaxed">
              <span className="text-[var(--muted)] uppercase tracking-wide text-[0.6rem]">Director · </span>
              {directors.map((name, i) => (
                <span key={name}>
                  {i > 0 && ", "}
                  <button
                    type="button"
                    className="text-[var(--accent2-bright)] hover:underline"
                    onClick={() => onDirectorClick(name)}
                  >
                    {name}
                  </button>
                </span>
              ))}
            </p>
          )}

          {item.overview?.trim() && (
            <p className="text-sm text-[var(--muted)] mt-3 leading-relaxed">{item.overview}</p>
          )}

          {credits?.cast && credits.cast.length > 0 && (
            <p className="text-xs mt-3 leading-relaxed">
              <span className="text-[var(--muted)] uppercase tracking-wide text-[0.6rem]">Cast · </span>
              {credits.cast.slice(0, 12).map((name, i) => (
                <span key={`${name}-${i}`}>
                  {i > 0 && ", "}
                  <button
                    type="button"
                    className="text-[var(--text)]/85 hover:underline"
                    onClick={() => onCastClick(name)}
                  >
                    {name}
                  </button>
                </span>
              ))}
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handlePrimary}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--accent)] text-white hover:opacity-90"
            >
              {item.in_library && item.video_path ? "Play in VLC" : "Search 1337x"}
            </button>
            <button
              type="button"
              onClick={() => toggleWatched(stateId)}
              className={`px-3 py-1.5 rounded-lg text-xs border ${
                isWatched
                  ? "border-[var(--owned)] text-[var(--owned)]"
                  : "border-[var(--border)] text-[var(--muted)]"
              }`}
            >
              {isWatched ? "Watched" : "Mark watched"}
            </button>
            <button
              type="button"
              onClick={() => toggleFavorite(stateId)}
              className={`px-3 py-1.5 rounded-lg text-xs border ${
                isFav ? "border-[var(--fav)] text-[var(--fav)]" : "border-[var(--border)] text-[var(--muted)]"
              }`}
            >
              {isFav ? "Favorited" : "Favorite"}
            </button>
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--border)] flex flex-wrap gap-2">
            <button
              type="button"
              className="px-2.5 py-1 rounded-full text-[0.65rem] font-semibold border border-[var(--border)] text-[var(--muted)] hover:border-[var(--accent2-bright)] hover:text-[var(--text)]"
              onClick={() => openExternal(item.tmdb_url)}
            >
              TMDB
            </button>
            <button
              type="button"
              className="px-2.5 py-1 rounded-full text-[0.65rem] font-semibold border border-[var(--border)] text-[var(--muted)] hover:border-[var(--accent2-bright)] hover:text-[var(--text)]"
              onClick={() => openExternal(buildLetterboxdUrl(item.title, item.year, "movie"))}
            >
              Letterboxd
            </button>
            <button
              type="button"
              className="px-2.5 py-1 rounded-full text-[0.65rem] font-semibold border border-[var(--border)] text-[var(--muted)] hover:border-[var(--accent2-bright)] hover:text-[var(--text)]"
              onClick={() => openExternal(buildWebSearchUrl(item.title, item.year, "movie"))}
            >
              1337x
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}