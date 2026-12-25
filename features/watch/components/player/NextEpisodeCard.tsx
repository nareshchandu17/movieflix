import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { usePlayerState } from '@/features/watch/hooks/usePlayerState';
import { PlayCircle, X } from 'lucide-react';

interface NextEpisodeCardProps {
  nextEpisode?: {
    title: string;
    thumbnailUrl?: string;
    onPlay?: () => void;
  };
}

export function NextEpisodeCard({ nextEpisode }: NextEpisodeCardProps = {}) {
  const { currentTime, duration, controlsVisible } = usePlayerState();
  const [isDismissed, setIsDismissed] = useState(false);
  const showNext = Boolean(nextEpisode) && duration > 0 && (currentTime / duration) > 0.92 && !isDismissed;

  useEffect(() => {
    if (showNext && currentTime >= duration - 0.5) {
      nextEpisode?.onPlay?.();
    }
  }, [currentTime, duration, showNext, nextEpisode]);

  return (
    <AnimatePresence>
      {showNext && nextEpisode && (
        <motion.div
          initial={{ opacity: 0, x: 80 }}
          animate={{ 
            opacity: 1, 
            x: 0,
            y: controlsVisible ? 0 : 64
          }}
          exit={{ opacity: 0, x: 80 }}
          transition={{ type: 'spring', stiffness: 300, damping: 25 }}
          className="absolute bottom-[90px] right-8 z-50 bg-[rgba(20,20,20,0.96)] border border-white/10 rounded-md overflow-hidden flex shadow-2xl w-[320px] pointer-events-auto"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="relative w-[120px] h-[68px] flex-shrink-0 cursor-pointer group bg-zinc-900 flex items-center justify-center"
            onClick={() => nextEpisode.onPlay?.()}
          >
            {nextEpisode.thumbnailUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={nextEpisode.thumbnailUrl} alt={nextEpisode.title} className="w-full h-full object-cover" />
            ) : (
              <PlayCircle className="w-8 h-8 text-white/60" />
            )}
            <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
              <PlayCircle className="w-8 h-8 text-white" />
            </div>
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
               <motion.div 
                 className="h-full bg-white" 
                 initial={{ width: '100%' }}
                 animate={{ width: '0%' }}
                 transition={{ duration: 10, ease: 'linear' }}
               />
            </div>
          </button>
          
          <div className="flex-1 p-3 min-w-0 flex flex-col justify-center relative">
            <button 
              type="button"
              onClick={() => setIsDismissed(true)}
              className="absolute top-1 right-1 p-1 text-white/50 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
            <span className="text-[11px] font-semibold text-white/60 uppercase tracking-wider mb-0.5">Next Episode</span>
            <span className="text-sm font-bold text-white truncate pr-4">{nextEpisode.title}</span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
