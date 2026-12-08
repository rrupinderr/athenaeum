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
import type { MediaTitle } from "@/types/library";

type MediaDetailContextValue = {
  activeTitle: MediaTitle | null;
  isOpen: boolean;
  openDetail: (title: MediaTitle) => void;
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
  const [activeTitle, setActiveTitle] = useState<MediaTitle | null>(null);

  const openDetail = useCallback(
    (title: MediaTitle) => {
      if (!enabled) return;
      setActiveTitle(title);
    },
    [enabled]
  );

  const closeDetail = useCallback(() => {
    setActiveTitle(null);
  }, []);

  useEffect(() => {
    if (!activeTitle) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") closeDetail();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTitle, closeDetail]);

  const value = useMemo(
    () => ({
      activeTitle: enabled ? activeTitle : null,
      isOpen: enabled && activeTitle != null,
      openDetail,
      closeDetail,
      detailPanelEnabled: enabled,
    }),
    [activeTitle, openDetail, closeDetail, enabled]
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
    closeDetail: ctx?.closeDetail,
    detailPanelEnabled: ctx?.detailPanelEnabled ?? false,
  };
}