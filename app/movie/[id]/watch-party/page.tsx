import { Suspense } from "react";
import { LandingContent } from "./LandingContent";

export default async function WatchPartyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-[#050505] flex items-center justify-center">
        <div className="w-16 h-16 border-4 border-red-500 border-t-transparent rounded-full animate-spin" />
      </div>
    }>
      <LandingContent movieId={id} />
    </Suspense>
  );
}
