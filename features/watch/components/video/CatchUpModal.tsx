"use client";

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { X, Volume2, VolumeX, Clock, Users, PlayCircle, Loader2 } from "lucide-react";
import { getCsrfHeaders } from "@/lib/csrf-client";

interface CatchUpModalProps {
  contentId: string;
  contentType: "Movie" | "Series";
  skippedFrom: number;
  skippedTo: number;
  onClose: () => void;
}

export default function CatchUpModal({ contentId, contentType, skippedFrom, skippedTo, onClose }: CatchUpModalProps) {
  const [data, setData] = useState<any>(null);
  const [format, setFormat] = useState<'short' | 'medium' | 'long'>('medium');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);

  useEffect(() => {
    let isCancelled = false;

    async function fetchSummary() {
      setIsLoading(true);
      setError(null);
      try {
        const response = await fetch("/api/catch-up/summary", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getCsrfHeaders() },
          body: JSON.stringify({ 
            contentId, 
            contentType, 
            skippedFrom: { timestamp: skippedFrom }, 
            skippedTo: { timestamp: skippedTo } 
          }),
        });
        if (!response.ok) {
          throw new Error("Failed to load catch-up summary");
        }
        const result = await response.json();
        if (!isCancelled) {
          if (result.success) {
            setData(result);
          } else {
            setError(result.error || "Unable to generate catch-up summary");
          }
        }
      } catch (err) {
        console.error("Failed to fetch catch-up:", err);
        if (!isCancelled) {
          setError(err instanceof Error ? err.message : "Failed to load catch-up summary");
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    }

    fetchSummary();

    return () => {
      isCancelled = true;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [contentId, contentType, skippedFrom, skippedTo]);

  const summaryText = data?.formats?.[format] || "";

  const handleToggleSpeech = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !summaryText) {
      return;
    }

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(summaryText);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);
    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-black/80 backdrop-blur-sm"
      />
      
      <motion.div
        initial={{ opacity: 0, scale: 0.9, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="relative w-full max-w-4xl bg-[#0a0a0a] border border-white/10 rounded-3xl overflow-hidden shadow-2xl"
      >
        <div className="flex h-[600px]">
          {/* Sidebar - Timeline */}
          <div className="w-1/3 border-r border-white/5 bg-black/40 p-8 space-y-8 hidden md:block overflow-y-auto">
            <h3 className="text-sm font-bold uppercase tracking-widest text-white/30 flex items-center gap-2">
              <Clock className="w-4 h-4" /> Timeline
            </h3>
            <div className="space-y-6">
              {data?.timeline?.map((item: any, i: number) => (
                <div key={i} className="flex gap-4 relative">
                  {i < data.timeline.length - 1 && (
                    <div className="absolute left-[7px] top-6 bottom-[-24px] w-0.5 bg-white/5" />
                  )}
                  <div className="w-4 h-4 rounded-full bg-blue-500 mt-1 ring-4 ring-blue-500/20 z-10" />
                  <div>
                    <span className="text-xs text-white/30 font-mono">
                      {Math.floor(item.time / 60)}:{(item.time % 60).toString().padStart(2, '0')}
                    </span>
                    <p className="text-sm font-medium text-white/80">{item.summary}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Main Content */}
          <div className="flex-1 p-8 flex flex-col">
            <div className="flex justify-between items-start mb-8">
              <div>
                <h2 className="text-3xl font-bold">Narrative Catch-up</h2>
                <p className="text-white/40">Bridging the gap safely</p>
              </div>
              <button 
                type="button"
                onClick={onClose}
                className="p-2 hover:bg-white/5 rounded-full transition-colors"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto pr-4 custom-scrollbar space-y-8">
              {isLoading ? (
                <div className="h-full flex flex-col items-center justify-center gap-3 text-white/50">
                  <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
                  <p className="text-sm">Generating catch-up summary...</p>
                </div>
              ) : error ? (
                <div className="h-full flex flex-col items-center justify-center gap-3 text-center">
                  <p className="text-red-400 font-medium">{error}</p>
                </div>
              ) : (
                <>
                  {/* Summary Selector */}
                  <div className="flex p-1 bg-white/5 rounded-xl w-fit">
                    {(['short', 'medium', 'long'] as const).map((f) => (
                      <button
                        type="button"
                        key={f}
                        onClick={() => {
                          if (isSpeaking && typeof window !== "undefined" && "speechSynthesis" in window) {
                            window.speechSynthesis.cancel();
                            setIsSpeaking(false);
                          }
                          setFormat(f);
                        }}
                        className={`px-4 py-1.5 rounded-lg text-sm font-bold capitalize transition-all ${
                          format === f ? 'bg-white text-black shadow-lg' : 'text-white/40 hover:text-white/60'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>

                  {/* Summary Text */}
                  <div className="relative group pr-14">
                    <p className="text-xl leading-relaxed text-white/90 font-serif italic">
                      {summaryText ? `"${summaryText}"` : "No summary available for this segment."}
                    </p>
                    <button
                      type="button"
                      onClick={handleToggleSpeech}
                      disabled={!summaryText}
                      aria-label={isSpeaking ? "Stop narration" : "Listen to summary"}
                      className="absolute right-0 bottom-0 p-3 bg-blue-600 rounded-full shadow-lg hover:bg-blue-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {isSpeaking ? (
                        <VolumeX className="w-5 h-5 text-white" />
                      ) : (
                        <Volume2 className="w-5 h-5 text-white" />
                      )}
                    </button>
                  </div>

                  {/* Character States */}
                  {Array.isArray(data?.characterSnapshot) && data.characterSnapshot.length > 0 && (
                    <div className="space-y-4">
                      <h3 className="text-xs font-bold uppercase tracking-widest text-white/30 flex items-center gap-2">
                        <Users className="w-4 h-4" /> Current State
                      </h3>
                      <div className="grid grid-cols-2 gap-4">
                        {data.characterSnapshot.map((char: any, i: number) => (
                          <div key={i} className="p-4 bg-white/5 rounded-2xl border border-white/5">
                            <span className="text-xs text-white/40 block mb-1">{char.name}</span>
                            <p className="font-bold text-sm mb-1">{char.emotionalState}</p>
                            <span className="text-[10px] text-blue-400 uppercase font-bold">{char.location}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="mt-8 pt-6 border-t border-white/5 flex gap-4">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 bg-white text-black py-4 rounded-2xl font-bold flex items-center justify-center gap-2 hover:bg-white/90 transition-all active:scale-95"
              >
                Resume Watching <PlayCircle className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
