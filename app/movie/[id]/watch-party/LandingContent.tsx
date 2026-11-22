"use client";

import { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession, signIn } from "next-auth/react";
import { motion } from "framer-motion";
import { Play, Users, Tv, Sparkles, ArrowRight, AlertTriangle } from "lucide-react";
import { Button } from "@/features/shared/components/ui/button";
import { Input } from "@/features/shared/components/ui/input";

type WatchableContent = {
  id: string;
  tmdbId?: number;
  title: string;
  year: number | null;
  type: "movie" | "series";
};

function getCsrfToken(): string {
  const cookie = document.cookie
    .split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith("csrf_token="));
  const token = cookie?.slice("csrf_token=".length);

  if (!token) {
    throw new Error("Security token is missing. Refresh the page and try again.");
  }

  return token;
}

export const LandingContent = ({ movieId }: { movieId: string }) => {
  const [mode, setMode] = useState<"idle" | "create" | "join">("idle");
  const [userName, setUserName] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [roomCodeError, setRoomCodeError] = useState<string | null>(null);
  const [userNameError, setUserNameError] = useState<string | null>(null);
  const [joinState, setJoinState] = useState<"idle" | "checking" | "expired" | "not_found" | "success">("idle");
  const [movies, setMovies] = useState<WatchableContent[]>([]);
  const [selectedMovieId, setSelectedMovieId] = useState<string>(movieId);
  const [isLoadingMovies, setIsLoadingMovies] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const { data: session, status } = useSession();
  const searchParams = useSearchParams();
  const router = useRouter();

  useEffect(() => {
    const queryRoomCode = searchParams?.get("roomCode")?.trim().toUpperCase();
    if (queryRoomCode) {
      setRoomCode(queryRoomCode);
      setMode("join");
    }
  }, [searchParams]);

  // Load display name if available
  useEffect(() => {
    const storedName = localStorage.getItem('watch_party_name') || session?.user?.name || "";
    if (storedName) {
      setUserName(storedName);
    }
  }, [session]);

  // Load movies for selection
  useEffect(() => {
    if (status !== "authenticated") return;

    const fetchMovies = async () => {
      setIsLoadingMovies(true);
      try {
        const moviesUrl = `/api/watchparty/movies?movieId=${encodeURIComponent(movieId)}`;
        const res = await fetch(moviesUrl);
        const data = await res.json();
        if (data.success && data.items) {
          setMovies(data.items);
          
          // Auto-select the movie from URL - find by tmdbId or id
          const matchedMovie = data.items.find((movie: WatchableContent) => 
            movie.tmdbId?.toString() === movieId || movie.id === movieId
          );
          if (matchedMovie) {
            setSelectedMovieId(matchedMovie.id);
          } else {
            // If no match found, use the first item that has a tmdbId
            const firstMovie = data.items.find((item: WatchableContent) => item.tmdbId);
            if (firstMovie) {
              setSelectedMovieId(firstMovie.id);
            }
          }
        }
      } catch (err) {
        console.error("❌ Failed to load movies:", err);
      } finally {
        setIsLoadingMovies(false);
      }
    };
    
    fetchMovies();
  }, [status, movieId]);

  const selectedMovie = movies.find((movie) => (
    movie.id === selectedMovieId || movie.tmdbId?.toString() === selectedMovieId
  )) || movies.find((movie) => movie.tmdbId?.toString() === movieId);

  const handleCreate = async () => {
    if (!userName.trim() || !selectedMovieId || !selectedMovie) return;
    setErrorMessage(null);
    try {
      const roomName = `${userName.trim()}'s Watch Party`;
      const response = await fetch("/api/pusher/watchparty/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": getCsrfToken(),
        },
        body: JSON.stringify({
          roomName,
          movieId: selectedMovie.id,
        }),
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || "Failed to create room");
      }

      const data = await response.json();
      localStorage.setItem('watch_party_name', userName.trim());
      router.push(`/watch-party/room/${data.roomId}`);
    } catch (err: any) {
      console.error("❌ Room creation error:", err);
      setErrorMessage(err.message || "Failed to create watch party room.");
    }
  };

  const handleJoin = async () => {
    // Validate room code
    setRoomCodeError(null);
    setUserNameError(null);
    setJoinState("idle");

    const code = roomCode.trim().toUpperCase();
    const name = userName.trim();

    let valid = true;

    // Room code: must be exactly 6–8 uppercase alphanumeric characters
    if (!code) {
      setRoomCodeError("Room code is required.");
      valid = false;
    } else if (!/^[A-Z0-9]{6,8}$/.test(code)) {
      setRoomCodeError(`Room codes are 6–8 characters (letters and numbers only). You entered ${code.length} character${code.length !== 1 ? "s" : ""}.`);
      valid = false;
    }

    // Display name: 1–40 characters
    if (!name) {
      setUserNameError("Display name is required.");
      valid = false;
    } else if (name.length > 40) {
      setUserNameError("Display name must be 40 characters or fewer.");
      valid = false;
    }

    if (!valid) return;

    setErrorMessage(null);
    setJoinState("checking");

    try {
      const response = await fetch("/api/pusher/watchparty/join", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": getCsrfToken(),
        },
        body: JSON.stringify({
          roomId: code,
          userName: name,
        }),
      });

      const errData = await response.json();

      if (!response.ok) {
        // Distinguish between expired/ended vs wrong code
        if (response.status === 404) {
          setJoinState("not_found");
          return;
        }
        // Check for specific expired/inactive room message
        if (errData.error?.toLowerCase().includes("expired") || errData.error?.toLowerCase().includes("inactive")) {
          setJoinState("expired");
          return;
        }
        throw new Error(errData.error || "Failed to join room");
      }

      localStorage.setItem('watch_party_name', name);
      setJoinState("success");
      router.push(`/watch-party/room/${code}`);
    } catch (err: any) {
      setJoinState("idle");
      console.error("❌ Room join error:", err);
      setErrorMessage(err.message || "Failed to join room. Please verify the code.");
    }
  };

  if (status === "loading") {
    return (
      <div className="min-h-screen bg-[hsl(240,20%,4%)] relative overflow-hidden flex items-center justify-center">
        {/* Ambient background effects */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute top-[-20%] left-[-10%] w-[500px] h-[500px] rounded-full bg-red-500/5 blur-[120px]" />
        </div>
        <div className="relative z-10 w-full max-w-lg px-6">
          <div className="text-center mb-12 animate-pulse">
            <div className="inline-block w-48 h-8 rounded-full bg-white/5 mb-8" />
            <div className="h-16 w-3/4 bg-white/5 rounded-2xl mx-auto mb-4" />
            <div className="h-4 w-2/3 bg-white/5 rounded mx-auto" />
          </div>
          <div className="space-y-4 animate-pulse">
            <div className="w-full h-24 rounded-xl bg-white/5 border border-white/5" />
            <div className="w-full h-24 rounded-xl bg-white/5 border border-white/5" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[hsl(240,20%,4%)] relative overflow-hidden flex items-center justify-center">
      {/* Ambient background effects */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-[-20%] left-[-10%] w-[500px] h-[500px] rounded-full bg-red-500/10 blur-[120px]" />
        <div className="absolute bottom-[-20%] right-[-10%] w-[600px] h-[600px] rounded-full bg-red-500/8 blur-[150px]" />
        <div className="absolute top-[40%] right-[20%] w-[300px] h-[300px] rounded-full bg-red-600/5 blur-[100px]" />
      </div>

      {/* Grid pattern overlay */}
      <div className="absolute inset-0 opacity-[0.05]" style={{
        backgroundImage: `linear-gradient(rgba(255, 255, 255, 0.1) 1px, transparent 1px), linear-gradient(90deg, rgba(255, 255, 255, 0.1) 1px, transparent 1px)`,
        backgroundSize: '60px 60px'
      }} />

      <div className="relative z-10 w-full max-w-lg px-6">
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: "easeOut" }}
          className="text-center mb-12"
        >
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 0.2, duration: 0.5 }}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full glass-subtle mb-8 text-sm text-white/80"
          >
            <Sparkles className="w-4 h-4 text-red-500" />
            Watch Together, Anywhere
          </motion.div>

          <h1 className="text-5xl md:text-6xl font-display font-bold tracking-tight mb-4">
            <span className="text-red-400 drop-shadow-lg drop-shadow-red-500/50">Watch</span>
            <span className="text-red-500 drop-shadow-lg drop-shadow-red-500/50"> Party</span>
          </h1>
          <p className="text-white/90 text-lg max-w-md mx-auto" style={{ textWrap: 'balance' }}>
            Share a room, chat in real time, and watch together.
          </p>
        </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4, duration: 0.5 }}
          >
            {errorMessage && (
              <div className="mb-6 p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm flex items-start justify-between gap-3 shadow-[0_0_20px_rgba(229,9,20,0.1)]">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                  <span className="font-medium leading-relaxed">{errorMessage}</span>
                </div>
                <button 
                  onClick={() => setErrorMessage(null)}
                  className="text-red-400 hover:text-red-300 transition-colors shrink-0 px-2 py-0.5 rounded-md hover:bg-red-500/20"
                >
                  Dismiss
                </button>
              </div>
            )}

          {status === "unauthenticated" ? (
            <div className="glass rounded-xl p-8 text-center space-y-6">
              <div className="w-16 h-16 rounded-full bg-red-500/10 flex items-center justify-center mx-auto">
                <Users className="w-8 h-8 text-red-500" />
              </div>
              <div className="space-y-2">
                <h3 className="font-display font-semibold text-white text-xl">Sign In Required</h3>
                <p className="text-sm text-white/75 max-w-sm mx-auto">
                  Please sign in to your MovieFlix account to create or join a real-time watch party.
                </p>
              </div>
              <Button 
                onClick={() => signIn()} 
                className="w-full h-12 bg-red-500 text-white hover:bg-red-600 glow-primary-sm font-semibold text-base"
              >
                Sign In
              </Button>
            </div>
          ) : (
            <>
              {mode === "idle" && (
                <div className="space-y-4">
                  <button
                    onClick={() => setMode("create")}
                    className="group w-full glass rounded-xl p-6 text-left transition-all duration-300 hover:border-red-500/30 hover:glow-primary-sm"
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-xl bg-red-500/10 flex items-center justify-center group-hover:bg-red-500/20 transition-colors">
                        <Tv className="w-6 h-6 text-red-500" />
                      </div>
                      <div className="flex-1">
                        <h3 className="font-display font-semibold text-white text-lg">Start Watch Party</h3>
                        <p className="text-sm text-white/80">Create a room and invite friends</p>
                      </div>
                      <ArrowRight className="w-5 h-5 text-muted-foreground group-hover:text-red-500 group-hover:translate-x-1 transition-all" />
                    </div>
                  </button>

                  <button
                    onClick={() => setMode("join")}
                    className="group w-full glass rounded-xl p-6 text-left transition-all duration-300 hover:border-red-500/30 hover:glow-primary-sm"
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-xl bg-secondary flex items-center justify-center group-hover:bg-red-500/10 transition-colors">
                        <Users className="w-6 h-6 text-muted-foreground group-hover:text-red-500 transition-colors" />
                      </div>
                      <div className="flex-1">
                        <h3 className="font-display font-semibold text-white text-lg">Join Party</h3>
                        <p className="text-sm text-white/80">Enter a room code to join</p>
                      </div>
                      <ArrowRight className="w-5 h-5 text-muted-foreground group-hover:text-red-500 group-hover:translate-x-1 transition-all" />
                    </div>
                  </button>
                </div>
              )}

              {mode === "create" && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="glass rounded-xl p-8 space-y-5"
                >
                  <div>
                    <h3 className="font-display font-semibold text-white text-lg mb-1">Create a Room</h3>
                    <p className="text-sm text-white/80">Select content and enter display name</p>
                  </div>
                  
                  <div className="space-y-2">
                    <label className="text-xs font-semibold uppercase tracking-wider text-white/60">Selected Content</label>
                    {isLoadingMovies ? (
                      <div className="h-12 w-full rounded-lg bg-zinc-900 border border-white/5 animate-pulse relative overflow-hidden">
                        <div className="absolute inset-0 -translate-x-full animate-[shimmer_1.5s_infinite] bg-gradient-to-r from-transparent via-white/5 to-transparent" />
                      </div>
                    ) : (
                      <div
                        role="group"
                        aria-label="Selected content"
                        className="w-full min-h-12 rounded-lg border border-white/10 bg-zinc-900 px-4 py-3"
                      >
                        {selectedMovie ? (
                          <>
                            <p className="text-sm font-semibold text-white">{selectedMovie.title}</p>
                            <p className="mt-1 text-xs text-white/65">
                              {selectedMovie.year ?? "Year unavailable"} · {selectedMovie.type === "series" ? "Series" : "Movie"}
                            </p>
                          </>
                        ) : (
                          <p className="text-sm text-white/65">Selected content is unavailable.</p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-semibold uppercase tracking-wider text-white/60">Display Name</label>
                    <Input
                      placeholder="Your display name"
                      value={userName}
                      onChange={(e) => setUserName(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                      className="glass border-border/50 h-12 bg-zinc-900/80 text-white placeholder:text-white/50 focus:bg-zinc-900 focus:text-white focus:border-red-500/50 focus:ring-red-500/20 disabled:bg-zinc-900/60 disabled:text-white/60"
                    />
                  </div>

                  <div className="flex gap-3 pt-2">
                    <Button variant="ghost" onClick={() => setMode("idle")} className="flex-1 h-12 text-white/80 hover:text-white">
                      Back
                    </Button>
                    <Button onClick={handleCreate} disabled={!userName.trim() || !selectedMovieId || !selectedMovie} className="flex-1 h-12 bg-red-500 text-white hover:bg-red-600 glow-primary-sm font-semibold">
                      <Play className="w-4 h-4 mr-2" />
                      Create Room
                    </Button>
                  </div>
                </motion.div>
              )}

              {mode === "join" && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="glass rounded-xl p-8 space-y-5"
                >
                  <div>
                    <h3 className="font-display font-semibold text-white text-lg mb-1">Join a Party</h3>
                    <p className="text-sm text-white/70">Enter the 6–8 character room code and your display name.</p>
                  </div>

                  {/* Expired room state */}
                  {joinState === "expired" && (
                    <motion.div
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="rounded-xl border border-amber-500/30 bg-amber-500/8 p-4 flex items-start gap-3"
                    >
                      <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-semibold text-amber-300">Room no longer active</p>
                        <p className="text-xs text-amber-400/80 mt-0.5">This watch party has ended or expired. The room code is no longer valid. Ask the host to create a new room.</p>
                      </div>
                    </motion.div>
                  )}

                  {/* Not found state */}
                  {joinState === "not_found" && (
                    <motion.div
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="rounded-xl border border-red-500/30 bg-red-500/8 p-4 flex items-start gap-3"
                    >
                      <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-semibold text-red-300">Room not found</p>
                        <p className="text-xs text-red-400/80 mt-0.5">No room with that code exists. Double-check the code and try again.</p>
                      </div>
                    </motion.div>
                  )}

                  {/* Room code field */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold uppercase tracking-wider text-white/60">Room Code</label>
                    <div className="relative">
                      <Input
                        placeholder="e.g. S0KRD5"
                        value={roomCode}
                        onChange={(e) => {
                          const val = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
                          setRoomCode(val);
                          setRoomCodeError(null);
                          setJoinState("idle");
                        }}
                        onKeyDown={(e) => e.key === "Enter" && handleJoin()}
                        maxLength={8}
                        className={`glass border-border/50 h-12 font-mono tracking-[0.3em] text-white text-center text-lg uppercase placeholder:text-white/30 placeholder:tracking-normal focus:border-red-500/50 focus:ring-red-500/20 ${roomCodeError ? "border-red-500/60 bg-red-500/5" : ""}`}
                        spellCheck={false}
                        autoComplete="off"
                        autoCapitalize="characters"
                      />
                      {/* Character count hint */}
                      <span className={`absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold tabular-nums ${
                        roomCode.length === 0 ? "text-zinc-600" :
                        roomCode.length >= 6 && roomCode.length <= 8 ? "text-emerald-500" :
                        "text-red-400"
                      }`}>
                        {roomCode.length}/8
                      </span>
                    </div>
                    {roomCodeError && (
                      <motion.p
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="text-xs text-red-400 flex items-center gap-1.5 mt-1"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        {roomCodeError}
                      </motion.p>
                    )}
                    <p className="text-[11px] text-white/40">Room codes are 6–8 uppercase letters and numbers.</p>
                  </div>

                  {/* Display name field */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold uppercase tracking-wider text-white/60">Display Name</label>
                    <Input
                      placeholder="Your name in the room"
                      value={userName}
                      onChange={(e) => {
                        setUserName(e.target.value);
                        setUserNameError(null);
                      }}
                      onKeyDown={(e) => e.key === "Enter" && handleJoin()}
                      maxLength={40}
                      className={`glass border-border/50 h-12 text-white placeholder:text-white/40 focus:border-red-500/50 focus:ring-red-500/20 ${userNameError ? "border-red-500/60 bg-red-500/5" : ""}`}
                    />
                    {userNameError && (
                      <motion.p
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="text-xs text-red-400 flex items-center gap-1.5 mt-1"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        {userNameError}
                      </motion.p>
                    )}
                  </div>

                  <div className="flex gap-3 pt-1">
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setMode("idle");
                        setRoomCodeError(null);
                        setUserNameError(null);
                        setJoinState("idle");
                      }}
                      className="flex-1 h-12 text-white/80 hover:text-white"
                    >
                      Back
                    </Button>
                    <Button
                      onClick={handleJoin}
                      disabled={joinState === "checking" || joinState === "success"}
                      className="flex-1 h-12 bg-red-500 text-white hover:bg-red-600 glow-primary-sm font-semibold disabled:opacity-60"
                    >
                      {joinState === "checking" ? (
                        <span className="flex items-center gap-2">
                          <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          Joining…
                        </span>
                      ) : joinState === "success" ? (
                        <span className="flex items-center gap-2">
                          <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          Entering room…
                        </span>
                      ) : (
                        <span className="flex items-center gap-2">
                          <Users className="w-4 h-4" />
                          Join Room
                        </span>
                      )}
                    </Button>
                  </div>
                </motion.div>
              )}
            </>
          )}
        </motion.div>

      </div>
    </div>
  );
};
