/**
 * @file device-identity.ts
 * @description Client-side device identity management for cross-device sync.
 * Generates a persistent, revocable device identifier stored in a cookie
 * and registered with the server via the authenticated API.
 */

"use client";

import { useEffect, useState, useCallback } from "react";
import Cookies from "js-cookie";

const DEVICE_ID_COOKIE = "mf_device_id";
const DEVICE_ID_LENGTH = 32;

export interface DeviceInfo {
  deviceId: string;
  deviceName: string;
  deviceType: "mobile" | "tablet" | "web" | "tv" | "desktop";
  browser?: string;
  os?: string;
}

/**
 * Detects the browser name from the user agent string.
 */
function detectBrowser(): string {
  if (typeof navigator === "undefined") return "Unknown";
  const ua = navigator.userAgent;
  if (ua.includes("Firefox")) return "Firefox";
  if (ua.includes("Edg")) return "Edge";
  if (ua.includes("Chrome")) return "Chrome";
  if (ua.includes("Safari")) return "Safari";
  if (ua.includes("OPR") || ua.includes("Opera")) return "Opera";
  return "Unknown";
}

/**
 * Detects the OS name from the user agent string.
 */
function detectOS(): string {
  if (typeof navigator === "undefined") return "Unknown";
  const ua = navigator.userAgent;
  const platform = navigator.platform;
  if (ua.includes("Win") || platform === "Win32") return "Windows";
  if (ua.includes("Mac") || platform === "MacIntel") return "macOS";
  if (ua.includes("Linux") || platform === "Linux") return "Linux";
  if (ua.includes("Android")) return "Android";
  if (/iPhone|iPad|iPod/.test(ua) || platform === "iPhone") return "iOS";
  return "Unknown";
}

/**
 * Detects the device type from screen size and user agent.
 */
function detectDeviceType(): "mobile" | "tablet" | "web" | "tv" | "desktop" {
  if (typeof navigator === "undefined") return "web";
  const ua = navigator.userAgent;
  if (ua.includes("TV") || ua.includes("SmartTV")) return "tv";
  if (/iPhone|Android.*Mobile/.test(ua)) return "mobile";
  if (/iPad|Android(?!.*Mobile)/.test(ua)) return "tablet";
  return "web";
}

/**
 * Generates a random device ID using crypto when available.
 */
function generateDeviceId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID().replace(/-/g, "");
  }
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  for (let i = 0; i < DEVICE_ID_LENGTH; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

/**
 * Gets or creates a persistent device ID stored in a cookie.
 * The cookie persists for 365 days and is not httpOnly so the client can read it.
 */
export function getDeviceId(): string {
  if (typeof window === "undefined") return "";

  let deviceId = Cookies.get(DEVICE_ID_COOKIE);
  if (!deviceId) {
    deviceId = generateDeviceId();
    Cookies.set(DEVICE_ID_COOKIE, deviceId, {
      expires: 365,
      sameSite: "lax",
      path: "/",
    });
  }
  return deviceId;
}

/**
 * Returns the current device info derived from the browser environment.
 */
export function getDeviceInfo(): DeviceInfo {
  const browser = detectBrowser();
  const os = detectOS();
  const deviceType = detectDeviceType();

  return {
    deviceId: getDeviceId(),
    deviceName: `${browser} on ${os}`,
    deviceType,
    browser,
    os,
  };
}

/**
 * Registers the current device with the server.
 * Called once on mount when the user is authenticated.
 */
export async function registerDevice(): Promise<{ success: boolean; error?: string }> {
  const info = getDeviceInfo();
  try {
    const response = await fetch("/api/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: info.deviceId,
        deviceName: info.deviceName,
        deviceType: info.deviceType,
        browser: info.browser,
        os: info.os,
      }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      return { success: false, error: data.error || `HTTP ${response.status}` };
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Network error" };
  }
}

/**
 * Sends a heartbeat to update the device's lastActiveAt timestamp.
 */
export async function sendHeartbeat(): Promise<void> {
  const deviceId = getDeviceId();
  if (!deviceId) return;
  try {
    await fetch("/api/devices", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId }),
    });
  } catch {
    // Silent fail - heartbeat is best-effort
  }
}

/**
 * React hook that manages the full device lifecycle:
 * registers on mount, sends periodic heartbeats, cleans up on unmount.
 */
export function useDeviceIdentity(isAuthenticated: boolean) {
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [registered, setRegistered] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      setDeviceId(null);
      setRegistered(false);
      return;
    }

    const id = getDeviceId();
    setDeviceId(id);

    let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    (async () => {
      const result = await registerDevice();
      if (cancelled) return;
      if (result.success) {
        setRegistered(true);
        // Send heartbeat every 60 seconds
        heartbeatInterval = setInterval(sendHeartbeat, 60_000);
      } else {
        setError(result.error || "Failed to register device");
      }
    })();

    return () => {
      cancelled = true;
      if (heartbeatInterval) clearInterval(heartbeatInterval);
    };
  }, [isAuthenticated]);

  return { deviceId, registered, error };
}
