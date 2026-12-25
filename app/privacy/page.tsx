import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy | MovieFlix",
  description: "Privacy Policy describing how MovieFlix handles your data.",
};

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-black text-zinc-300 px-6 py-24">
      <div className="max-w-3xl mx-auto space-y-10">
        <div className="space-y-3 border-b border-zinc-800 pb-6">
          <Link
            href="/home"
            className="text-xs font-semibold uppercase tracking-widest text-red-500 hover:text-red-400 transition-colors"
          >
            Back to MovieFlix
          </Link>
          <h1 className="text-4xl font-bold tracking-tight text-white">
            Privacy Policy
          </h1>
          <p className="text-sm text-zinc-500">
            Last updated: December 2026
          </p>
        </div>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">1. Information We Collect</h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            When you sign in with Google, we receive your verified email address, name, and
            profile picture to create and manage your MovieFlix account. We also store your
            profiles, watchlists, viewing progress, preferences, and active session metadata.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">2. How We Use Information</h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            We use your information to authenticate your sessions, sync watchlists and
            playback history across devices, enforce parental controls, process subscriptions,
            and keep your account secure.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">3. Cookies &amp; Security</h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            MovieFlix uses HTTP-only session cookies and CSRF protection tokens to keep your
            account secure. You can revoke individual device sessions or sign out from all
            devices at any time in{" "}
            <Link href="/settings" className="text-red-500 hover:text-red-400 underline">
              Settings
            </Link>
            .
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">4. Your Choices</h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            You can update your profile preferences, manage notifications, and control
            playback and privacy options directly from your account settings. Review our{" "}
            <Link href="/terms" className="text-red-500 hover:text-red-400 underline">
              Terms of Service
            </Link>{" "}
            for additional details.
          </p>
        </section>
      </div>
    </main>
  );
}
