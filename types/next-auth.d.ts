import { DefaultSession } from 'next-auth';

declare module 'next-auth' {
  interface Session {
    user: {
      id: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
      onboardingCompleted?: boolean;
      role?: string;
      verifiedProfiles?: string[];
    } & DefaultSession['user'];
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    id: string;
    onboardingCompleted?: boolean;
    role?: string;
    verifiedProfiles?: string[];
    sessionId?: string;
    sessionVersion?: number;
    revoked?: boolean;
  }
}
