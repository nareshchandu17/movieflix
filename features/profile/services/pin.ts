import { compare } from 'bcryptjs';

export const MAX_PIN_ATTEMPTS = 5;
export const PIN_LOCK_DURATION_MS = 30 * 1000;

export interface ProfilePinDocument {
  pin?: string | null;
  pinEnabled?: boolean;
  pinAttempts?: number;
  pinLockedUntil?: Date | string | null;
  save: () => Promise<unknown>;
}

export type VerifyProfilePinResult =
  | { ok: true }
  | {
      ok: false;
      status: 400 | 403 | 429;
      error: string;
      locked?: boolean;
      lockedUntil?: string;
      remainingSeconds?: number;
      attemptsRemaining?: number;
    };

/**
 * Centralized server-side profile PIN verification with shared lockout enforcement.
 * Mutates and persists `pinAttempts` and `pinLockedUntil` on the provided profile document.
 */
export async function verifyProfilePin(
  profile: ProfilePinDocument,
  candidatePin: unknown,
  options?: { wrongPinStatus?: 400 | 403 }
): Promise<VerifyProfilePinResult> {
  if (!profile.pinEnabled || !profile.pin) {
    return { ok: true };
  }

  const lockedUntilDate = profile.pinLockedUntil
    ? new Date(profile.pinLockedUntil)
    : null;

  if (lockedUntilDate && lockedUntilDate.getTime() > Date.now()) {
    const remainingSeconds = Math.ceil(
      (lockedUntilDate.getTime() - Date.now()) / 1000
    );
    return {
      ok: false,
      status: 429,
      locked: true,
      lockedUntil: lockedUntilDate.toISOString(),
      remainingSeconds,
      error: `Too many failed attempts. Profile locked. Try again in ${remainingSeconds}s.`,
    };
  }

  if (typeof candidatePin !== 'string' || !/^\d{4}$/.test(candidatePin)) {
    return {
      ok: false,
      status: 400,
      error: 'A valid 4-digit PIN is required',
    };
  }

  const isValid = await compare(candidatePin, profile.pin);

  if (!isValid) {
    const nextAttempts = (profile.pinAttempts || 0) + 1;

    if (nextAttempts >= MAX_PIN_ATTEMPTS) {
      const lockUntil = new Date(Date.now() + PIN_LOCK_DURATION_MS);
      profile.pinAttempts = 0;
      profile.pinLockedUntil = lockUntil;
      await profile.save();

      return {
        ok: false,
        status: 429,
        locked: true,
        lockedUntil: lockUntil.toISOString(),
        remainingSeconds: Math.ceil(PIN_LOCK_DURATION_MS / 1000),
        error: 'Too many failed attempts. Profile locked for 30 seconds.',
      };
    }

    profile.pinAttempts = nextAttempts;
    await profile.save();

    return {
      ok: false,
      status: options?.wrongPinStatus ?? 403,
      attemptsRemaining: MAX_PIN_ATTEMPTS - nextAttempts,
      error: 'Incorrect PIN. Try again.',
    };
  }

  if ((profile.pinAttempts || 0) !== 0 || profile.pinLockedUntil != null) {
    profile.pinAttempts = 0;
    profile.pinLockedUntil = null;
    await profile.save();
  }

  return { ok: true };
}
