import { ReactNode } from "react";

interface WatchPartyLayoutProps {
  children: ReactNode;
}

export default function WatchPartyLayout({ children }: WatchPartyLayoutProps) {
  return <>{children}</>;
}
