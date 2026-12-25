/**
 * @file useChapterDetection.ts
 * @description Custom React state hook for managing player chapter detection.
 */

import { useEffect } from 'react';
import { usePlayerState } from '@/features/watch/hooks/usePlayerState';

export function useChapterDetection(contentId: string) {
  const { setChapters, currentChapter } = usePlayerState();

  useEffect(() => {
    // Clear chapters until real chapter metadata is loaded from an API.
    setChapters([]);
  }, [contentId, setChapters]);

  return { currentChapter };
}
