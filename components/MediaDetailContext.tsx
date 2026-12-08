"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { FilmographyItem, MediaTitle } from "@/types/library";

export type MediaDetailSelection =
  | { kind: "library"; title: MediaTitle }
  | { kind: "missing"; item: FilmographyItem };

export function isLibraryDetailActive(selection: MediaDetailSelection | null | undefined, title: MediaTitle) {
  return selection?.kind === "library" && selection.title.id === title.id;
}

export function isMissingDetailActive(selection: MediaDetailSelection | null | undefined, item: FilmographyItem) {
  return selection?.kind === "missing" && selection.item.tmdb_id === item.tmdb_id;
}

type MediaDetailContextValue = {
  activeSelection: MediaDetailSelection | null;
  isOpen: boolean;
  openDetail: (selection: MediaDetailSelection) => void;
  openLibraryDetail: (title: MediaTitle) => void;
  openMissingDetail: (item: FilmographyItem) => void;
  closeDetail: () => void;
  detailPanelEnabled: boolean;
};

const MediaDetailContext = createContext<MediaDetailContextValue | null>(null);

export function MediaDetailProvider({
  children,
  enabled = true,
}: {
  children: ReactNode;
  enabled?: boolean;
}) {
  const [activeSelection, setActiveSelection] = useState<MediaDetailSelection | null>(null);

  const openDetail = useCallback(
    (selection: MediaDetailSelection) => {
      if (!enabled) return;
      setActiveSelection(selection);
    },
    [enabled]
  );

  const openLibraryDetail = useCallback(
    (title: MediaTitle) => openDetail({ kind: "library", title }),
    [openDetail]
  );

  const openMissingDetail = useCallback(
    (item: FilmographyItem) => openDetail({ kind: "missing", item }),
    [openDetail]
  );

  const closeDetail = useCallback(() => {
    setActiveSelection(null);
  }, []);

  useEffect(() => {
    if (!activeSelection) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") closeDetail();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeSelection, closeDetail]);

  const value = useMemo(
    () => ({
      activeSelection: enabled ? activeSelection : null,
      isOpen: enabled && activeSelection != null,
      openDetail,
      openLibraryDetail,
      openMissingDetail,
      closeDetail,
      detailPanelEnabled: enabled,
    }),
    [activeSelection, openDetail, openLibraryDetail, openMissingDetail, closeDetail, enabled]
  );

  return <MediaDetailContext.Provider value={value}>{children}</MediaDetailContext.Provider>;
}

export function useMediaDetail() {
  return useContext(MediaDetailContext);
}

export function useMediaDetailActions() {
  const ctx = useMediaDetail();
  return {
    openDetail: ctx?.openDetail,
    openLibraryDetail: ctx?.openLibraryDetail,
    openMissingDetail: ctx?.openMissingDetail,
    closeDetail: ctx?.closeDetail,
    detailPanelEnabled: ctx?.detailPanelEnabled ?? false,
  };
}