import { Metadata } from "next";
import ActressDetailPage from "@/features/movie/components/actresses/ActressDetailPage";
import { api } from "@/lib/api";

interface PageProps {
  params: Promise<{ id: string }>;
}

export const metadata: Metadata = {
  title: "Actress Details | MovieFlix",
  description: "Explore detailed information about your favorite actresses, including their filmography, biography, and career highlights.",
  openGraph: {
    title: "Actress Details | MovieFlix",
    description: "Discover comprehensive details about talented actresses from around the world.",
    type: "website",
  },
};

export default async function ActressDetailPageRoute({ params }: PageProps) {
  const { id } = await params;
  let actressName = decodeURIComponent(id);

  if (/^\d+$/.test(id)) {
    try {
      const person = await api.getPersonDetails(Number(id));
      if (person?.name) {
        actressName = person.name;
      }
    } catch {
      // Fall back to raw id string if TMDB lookup fails
    }
  }

  return <ActressDetailPage actressName={actressName} />;
}
