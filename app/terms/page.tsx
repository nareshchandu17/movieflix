import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Service | MovieFlix",
  description: "Terms of Service for using MovieFlix.",
};

export default function TermsPage() {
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
            Terms of Service
          </h1>
          <p className="text-sm text-zinc-500">
            Last updated: December 2026
          </p>
        </div>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">1. Acceptance of Terms</h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            By accessing or using MovieFlix, you agree to be bound by these Terms of Service
            and our{" "}
            <Link href="/privacy" className="text-red-500 hover:text-red-400 underline">
              Privacy Policy
            </Link>
            . If you do not agree, please discontinue use of the service.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">2. Accounts &amp; Authentication</h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            Access to personalized features requires signing in with a verified Google account.
            You are responsible for maintaining the security of your account and profiles, and
            for all activity that occurs under them.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">3. User Content</h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            Comments, watch parties, and fan reactions you submit must comply with applicable
            laws and community standards. Submitted fan reactions may be reviewed before
            appearing in public feeds.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">4. Subscriptions &amp; Availability</h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            Optional paid plans are billed according to the terms shown at checkout. We may
            update, modify, or discontinue features to improve reliability and security.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">5. Changes to These Terms</h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            We may revise these terms from time to time. Continued use of MovieFlix after
            updates are posted constitutes acceptance of the revised terms.
          </p>
        </section>
      </div>
    </main>
  );
}
