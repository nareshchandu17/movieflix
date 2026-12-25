import { motion } from 'framer-motion';
import { usePlayerState } from '@/features/watch/hooks/usePlayerState';
import { ChevronDown, PlayCircle } from 'lucide-react';
import { Episode } from '@/features/watch/types/player.types';

interface EpisodesPanelProps {
  episodes?: Episode[];
  currentEpisodeId?: string;
  onSelectEpisode?: (episode: Episode) => void;
}

export function EpisodesPanel({
  episodes = [],
  currentEpisodeId,
  onSelectEpisode,
}: EpisodesPanelProps = {}) {
  const { activePanel } = usePlayerState();

  if (activePanel !== 'episodes') return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.96 }}
      transition={{ type: 'spring', stiffness: 400, damping: 28 }}
      className="absolute bottom-[76px] right-8 bg-[rgba(20,20,20,0.96)] border-[0.5px] border-white/10 rounded-lg w-[360px] max-h-[400px] backdrop-blur-xl origin-bottom-right shadow-2xl z-50 flex flex-col"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Sticky Header */}
      <div className="sticky top-0 bg-[rgba(20,20,20,0.96)] z-10 p-4 border-b border-white/10 flex justify-between items-center rounded-t-lg">
        <span className="text-lg font-bold text-white flex items-center gap-2">
          Episodes
          <ChevronDown className="w-5 h-5 opacity-50" />
        </span>
      </div>

      {/* Episodes List */}
      <div className="overflow-y-auto custom-scrollbar flex-1 p-2">
        {episodes.length === 0 ? (
          <div className="p-6 text-center text-sm text-white/50">
            No episodes available for this title.
          </div>
        ) : (
          episodes.map((ep) => {
            const isActive = ep.id === currentEpisodeId;
            return (
              <button
                type="button"
                key={ep.id}
                onClick={() => onSelectEpisode?.(ep)}
                className={`w-full text-left flex gap-3 p-3 rounded-md cursor-pointer transition-colors group ${isActive ? 'bg-white/10' : 'hover:bg-white/5'}`}
              >
                <div className="relative w-[110px] h-[62px] flex-shrink-0 bg-zinc-900 rounded overflow-hidden flex items-center justify-center">
                  {ep.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={ep.thumbnailUrl} alt={ep.title} className="w-full h-full object-cover opacity-80 group-hover:opacity-100 transition-opacity" />
                  ) : (
                    <PlayCircle className="w-6 h-6 text-white/40" />
                  )}
                  <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <PlayCircle className="w-8 h-8 text-white" />
                  </div>
                </div>
                <div className="flex-1 flex flex-col justify-center min-w-0">
                  <div className="flex justify-between items-start mb-1">
                    <span className={`text-[13px] font-semibold truncate pr-2 ${isActive ? 'text-white' : 'text-white/90'}`}>
                      {ep.episodeNumber}. {ep.title}
                    </span>
                    <span className="text-[11px] text-white/50">{Math.floor(ep.duration / 60)}m</span>
                  </div>
                  <p className="text-[11px] text-white/50 line-clamp-2 leading-snug">
                    {ep.description}
                  </p>
                </div>
              </button>
            );
          })
        )}
      </div>
    </motion.div>
  );
}
