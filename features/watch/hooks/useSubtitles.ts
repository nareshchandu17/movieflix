/**
 * @file useSubtitles.ts
 * @description Custom React state hook for managing subtitle cues.
 */

import { useEffect, useState } from 'react';
import { usePlayerState } from '@/features/watch/hooks/usePlayerState';

export function useSubtitles() {
  const { subtitleTrack, currentTime } = usePlayerState();
  const [activeCue, setActiveCue] = useState<string>('');

  useEffect(() => {
    // Real VTT subtitle loading is not attached for this stream; keep cue empty instead of showing mock text.
    setActiveCue('');
  }, [currentTime, subtitleTrack]);

  return { activeCue };
}
