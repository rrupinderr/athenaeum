/** TMDB entity page for a library title. */
export function buildTmdbUrl(type: "movie" | "tv", tmdbId: number): string {
  return `https://www.themoviedb.org/${type}/${tmdbId}`;
}

/**
 * Letterboxd has no stable slug in this app without TMDB external_ids in library metadata.
 * Search is the reliable v1 link for movies and TV.
 */
export function buildLetterboxdUrl(title: string, year?: number | null, _type?: "movie" | "tv"): string {
  const parts = [title.trim()];
  if (year) parts.push(String(year));
  const q = encodeURIComponent(parts.join(" "));
  return `https://letterboxd.com/search/${q}/`;
}

export function openExternal(url: string): void {
  window.open(url, "_blank", "noopener,noreferrer");
}