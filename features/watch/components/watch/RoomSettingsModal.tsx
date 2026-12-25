"use client";

import { useState, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X, Gauge, Users, MessageSquare, Lock, Shield, PowerOff,
  ChevronRight, Check, Loader2, Unlock, Eye, EyeOff,
} from "lucide-react";
import { toast } from "sonner";
import { getCsrfHeaders } from "@/lib/csrf-client";

// ─── Types ───────────────────────────────────────────────────────────────────
interface RoomSettings {
  defaultQuality: string;
  maxParticipants: number;
  isPrivate: boolean;
  chatEnabled: boolean;
  roomLocked: boolean;
  isHost: boolean;
  hostId: string;
}

interface RoomSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  roomId: string;
  isHost: boolean;
  onEndParty: () => void;
}

// ─── Toggle ──────────────────────────────────────────────────────────────────
function Toggle({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => !disabled && onChange(!checked)}
      disabled={disabled}
      className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-500 disabled:cursor-not-allowed disabled:opacity-40 ${
        checked
          ? "border-pink-500/60 bg-gradient-to-r from-pink-600 to-pink-500 shadow-[0_0_12px_rgba(236,72,153,0.4)]"
          : "border-white/10 bg-white/8"
      }`}
    >
      <motion.span
        layout
        transition={{ type: "spring", stiffness: 700, damping: 35 }}
        className={`pointer-events-none h-5 w-5 rounded-full shadow-md ${
          checked ? "translate-x-[22px] bg-white" : "translate-x-[2px] bg-white/40"
        }`}
      />
    </button>
  );
}

// ─── Quality selector chip ───────────────────────────────────────────────────
const QUALITY_OPTIONS = ["auto", "360p", "480p", "720p", "1080p", "4k"];
const QUALITY_LABELS: Record<string, string> = {
  auto: "Auto", "360p": "360p", "480p": "480p", "720p": "720p", "1080p": "1080p", "4k": "4K",
};

function QualityPicker({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {QUALITY_OPTIONS.map((q) => (
        <button
          key={q}
          type="button"
          disabled={disabled}
          onClick={() => onChange(q)}
          className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
            value === q
              ? "bg-gradient-to-r from-pink-600 to-pink-500 text-white shadow-[0_0_10px_rgba(236,72,153,0.3)]"
              : "bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-white border border-white/8"
          }`}
        >
          {QUALITY_LABELS[q]}
        </button>
      ))}
    </div>
  );
}

// ─── Section header ──────────────────────────────────────────────────────────
function SectionHeader({
  icon,
  label,
  badge,
}: {
  icon: React.ReactNode;
  label: string;
  badge?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between pb-3">
      <div className="flex items-center gap-2.5">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/8 text-zinc-400">
          {icon}
        </div>
        <span className="text-sm font-bold text-white tracking-tight">{label}</span>
      </div>
      {badge}
    </div>
  );
}

function HostBadge() {
  return (
    <span className="rounded-full bg-pink-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-pink-400 border border-pink-500/20">
      Host only
    </span>
  );
}

function MembersBadge() {
  return (
    <span className="rounded-full bg-blue-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-blue-400 border border-blue-500/20">
      Members
    </span>
  );
}

// ─── Row ────────────────────────────────────────────────────────────────────
function SettingRow({
  label,
  hint,
  right,
}: {
  label: string;
  hint?: string;
  right: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5">
      <div className="min-w-0">
        <p className="text-sm font-medium text-white/90 leading-tight">{label}</p>
        {hint && <p className="mt-0.5 text-xs text-zinc-500 leading-snug">{hint}</p>}
      </div>
      <div className="shrink-0">{right}</div>
    </div>
  );
}

// ─── Divider ────────────────────────────────────────────────────────────────
function RowDivider() {
  return <div className="h-px bg-white/5 mx-0" />;
}

// ─── Main modal ─────────────────────────────────────────────────────────────
export function RoomSettingsModal({
  isOpen,
  onClose,
  roomId,
  isHost,
  onEndParty,
}: RoomSettingsModalProps) {
  const [settings, setSettings] = useState<RoomSettings | null>(null);
  const [draft, setDraft] = useState<Partial<RoomSettings>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showPasswordField, setShowPasswordField] = useState(false);
  const [passwordValue, setPasswordValue] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [endingParty, setEndingParty] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);

  // Fetch settings on open
  useEffect(() => {
    if (!isOpen || !roomId) return;
    let cancelled = false;
    setLoading(true);
    setDraft({});
    setHasChanges(false);
    setConfirmEnd(false);

    fetch(`/api/pusher/watchparty/settings?roomId=${encodeURIComponent(roomId)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("Failed to load room settings");
        return r.json();
      })
      .then((data) => {
        if (cancelled) return;
        if (data.success) {
          setSettings(data.settings);
          setDraft(data.settings);
          setShowPasswordField(Boolean(data.settings?.isPrivate));
        } else {
          toast.error(data.error || "Failed to load room settings");
        }
      })
      .catch(() => {
        if (!cancelled) toast.error("Failed to load room settings");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [isOpen, roomId]);

  const updateDraft = useCallback(<K extends keyof RoomSettings>(key: K, value: RoomSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setHasChanges(true);
  }, []);

  const handleSave = async () => {
    if (!hasChanges || saving) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = { roomId, ...draft };
      if (draft.isPrivate && passwordValue) {
        payload.password = passwordValue;
      }

      const res = await fetch("/api/pusher/watchparty/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getCsrfHeaders() },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save");

      setSettings(data.settings);
      setDraft(data.settings);
      setHasChanges(false);
      setPasswordValue("");
      toast.success("Room settings saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const handleEndParty = async () => {
    if (!confirmEnd) {
      setConfirmEnd(true);
      return;
    }
    setEndingParty(true);
    try {
      const res = await fetch("/api/pusher/watchparty/settings", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", ...getCsrfHeaders() },
        body: JSON.stringify({ roomId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to end party");
      toast.success("Watch party ended");
      onEndParty();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to end party");
      setConfirmEnd(false);
    } finally {
      setEndingParty(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm"
          />

          {/* Modal */}
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -12 }}
            transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
            className="fixed right-6 top-[76px] z-[201] w-[420px] max-h-[calc(100vh-100px)] overflow-hidden rounded-2xl"
            style={{
              background: "radial-gradient(ellipse at 50% 0%, rgba(236,72,153,0.08) 0%, transparent 60%), rgba(14,14,14,0.96)",
              border: "1px solid rgba(255,255,255,0.08)",
              boxShadow: "0 0 0 1px rgba(236,72,153,0.08), 0 32px 80px rgba(0,0,0,0.6), 0 0 60px rgba(236,72,153,0.06)",
              backdropFilter: "blur(32px)",
            }}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 pt-6 pb-4">
              <div>
                <h2 className="text-lg font-bold text-white tracking-tight">Room Settings</h2>
                <p className="mt-0.5 text-xs text-zinc-500">Manage your watch party experience</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/5 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>

            {/* Top glow line */}
            <div className="h-px mx-6 bg-gradient-to-r from-transparent via-pink-500/30 to-transparent" />

            {/* Content */}
            <div className="overflow-y-auto max-h-[calc(100vh-220px)] px-6 pb-2 pt-5 space-y-5"
              style={{ scrollbarWidth: "none" }}>

              {loading ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-7 w-7 animate-spin text-pink-500" />
                </div>
              ) : (
                <>
                  {/* ── 1. Playback ── */}
                  <section>
                    <SectionHeader
                      icon={<Gauge size={15} />}
                      label="Playback"
                      badge={<HostBadge />}
                    />
                    <div className="rounded-xl border border-white/5 bg-white/[0.03] overflow-hidden">
                      <div className="px-4">
                        <SettingRow
                          label="Playback control"
                          hint="Only the host or delegated member can control playback"
                          right={
                            <span className="text-xs font-semibold text-zinc-500">Host controlled</span>
                          }
                        />
                        <RowDivider />
                        <SettingRow
                          label="Default quality"
                          hint="Set preferred video quality for all participants"
                          right={null}
                        />
                        <div className="pb-4">
                          <QualityPicker
                            value={draft.defaultQuality ?? "auto"}
                            onChange={(v) => updateDraft("defaultQuality", v)}
                            disabled={!isHost}
                          />
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* ── 2. Participants & Permissions ── */}
                  <section>
                    <SectionHeader
                      icon={<Users size={15} />}
                      label="Participants & Permissions"
                      badge={<HostBadge />}
                    />
                    <div className="rounded-xl border border-white/5 bg-white/[0.03] overflow-hidden">
                      <div className="px-4">
                        <SettingRow
                          label="Max participants"
                          hint={`Currently set to ${draft.maxParticipants ?? 4}`}
                          right={
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={!isHost || (draft.maxParticipants ?? 4) <= 2}
                                onClick={() => updateDraft("maxParticipants", Math.max(2, (draft.maxParticipants ?? 4) - 1))}
                                className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/8 text-white hover:bg-white/15 disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-lg font-bold"
                              >−</button>
                              <span className="w-6 text-center text-sm font-bold text-white">
                                {draft.maxParticipants ?? 4}
                              </span>
                              <button
                                type="button"
                                disabled={!isHost || (draft.maxParticipants ?? 4) >= 50}
                                onClick={() => updateDraft("maxParticipants", Math.min(50, (draft.maxParticipants ?? 4) + 1))}
                                className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/8 text-white hover:bg-white/15 disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-lg font-bold"
                              >+</button>
                            </div>
                          }
                        />
                        <RowDivider />
                        <SettingRow
                          label="Room privacy"
                          hint={draft.isPrivate ? "Only invited members can join" : "Anyone with the room code can join"}
                          right={
                            <Toggle
                              checked={draft.isPrivate ?? false}
                              onChange={(v) => {
                                updateDraft("isPrivate", v);
                                setShowPasswordField(v);
                              }}
                              disabled={!isHost}
                            />
                          }
                        />
                        <AnimatePresence>
                          {showPasswordField && draft.isPrivate && isHost && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.2 }}
                              className="overflow-hidden"
                            >
                              <div className="pb-4">
                                <div className="relative">
                                  <input
                                    type={showPassword ? "text" : "password"}
                                    placeholder="Set room password…"
                                    value={passwordValue}
                                    onChange={(e) => setPasswordValue(e.target.value)}
                                    className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-pink-500/50 focus:outline-none pr-10"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setShowPassword((v) => !v)}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
                                  >
                                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                                  </button>
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>
                  </section>

                  {/* ── 3. Chat & Interaction ── */}
                  <section>
                    <SectionHeader
                      icon={<MessageSquare size={15} />}
                      label="Chat & Interaction"
                      badge={<MembersBadge />}
                    />
                    <div className="rounded-xl border border-white/5 bg-white/[0.03] overflow-hidden">
                      <div className="px-4">
                        <SettingRow
                          label="Room chat"
                          hint="Allow participants to send messages in the chat"
                          right={
                            <div className="flex items-center gap-2">
                              <span className={`text-xs font-semibold ${draft.chatEnabled !== false ? "text-emerald-400" : "text-zinc-500"}`}>
                                {draft.chatEnabled !== false ? "Enabled" : "Disabled"}
                              </span>
                              <Toggle
                                checked={draft.chatEnabled !== false}
                                onChange={(v) => updateDraft("chatEnabled", v)}
                                disabled={!isHost}
                              />
                            </div>
                          }
                        />
                      </div>
                    </div>
                  </section>

                  {/* ── 4. Room Management ── */}
                  <section>
                    <SectionHeader
                      icon={<Shield size={15} />}
                      label="Room Management"
                      badge={<HostBadge />}
                    />
                    <div className="rounded-xl border border-white/5 bg-white/[0.03] overflow-hidden">
                      <div className="px-4">
                        <SettingRow
                          label="Lock room"
                          hint="Prevent new participants from joining mid-party"
                          right={
                            <Toggle
                              checked={draft.roomLocked ?? false}
                              onChange={(v) => updateDraft("roomLocked", v)}
                              disabled={!isHost}
                            />
                          }
                        />
                        <RowDivider />
                        <SettingRow
                          label="Room visibility"
                          hint={draft.roomLocked ? "Room is locked — no new joins" : "Open to new participants"}
                          right={
                            draft.roomLocked
                              ? <Lock size={15} className="text-amber-400" />
                              : <Unlock size={15} className="text-emerald-400" />
                          }
                        />
                      </div>
                    </div>
                  </section>
                </>
              )}
            </div>

            {/* Footer */}
            {!loading && (
              <div className="px-6 pt-3 pb-6 space-y-3">
                {/* Save button */}
                {isHost && (
                  <motion.button
                    type="button"
                    onClick={handleSave}
                    disabled={!hasChanges || saving}
                    whileTap={{ scale: 0.98 }}
                    className="relative w-full overflow-hidden rounded-xl py-3 text-sm font-bold text-white transition-all disabled:cursor-not-allowed disabled:opacity-40"
                    style={{
                      background: hasChanges
                        ? "linear-gradient(135deg, #ec4899 0%, #db2777 100%)"
                        : "rgba(255,255,255,0.05)",
                      boxShadow: hasChanges ? "0 0 24px rgba(236,72,153,0.35)" : "none",
                    }}
                  >
                    {saving ? (
                      <span className="flex items-center justify-center gap-2">
                        <Loader2 size={15} className="animate-spin" />
                        Saving…
                      </span>
                    ) : hasChanges ? (
                      <span className="flex items-center justify-center gap-2">
                        <Check size={15} />
                        Save Changes
                      </span>
                    ) : (
                      "No changes"
                    )}
                  </motion.button>
                )}

                {/* Divider */}
                <div className="h-px bg-white/5" />

                {/* End Watch Party */}
                {isHost && (
                  <motion.button
                    type="button"
                    onClick={handleEndParty}
                    disabled={endingParty}
                    whileTap={{ scale: 0.98 }}
                    className={`w-full rounded-xl py-3 text-sm font-bold transition-all flex items-center justify-center gap-2 ${
                      confirmEnd
                        ? "bg-red-600/90 text-white border border-red-500/40 shadow-[0_0_20px_rgba(239,68,68,0.3)]"
                        : "bg-white/[0.03] border border-white/8 text-red-400 hover:bg-red-500/10 hover:border-red-500/20"
                    }`}
                  >
                    {endingParty ? (
                      <><Loader2 size={15} className="animate-spin" /> Ending…</>
                    ) : confirmEnd ? (
                      <><PowerOff size={15} /> Click again to confirm</>
                    ) : (
                      <><PowerOff size={15} /> End Watch Party</>
                    )}
                  </motion.button>
                )}
              </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
