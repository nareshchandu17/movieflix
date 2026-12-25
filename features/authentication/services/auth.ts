/**
 * @file auth.ts
 * @description Core utility services for MovieFlix authentication.
 * Uses strict Google OAuth.
 */

import NextAuth from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db";
import { isAdminEmail } from "@/lib/admin";
import User from "@/features/authentication/models/User";
import Collection from "@/features/history/models/Collection";
import {
  createSessionRecord,
  normalizeSessionVersion,
  revokeSingleSession,
  sanitizeDeviceId,
  validateSession,
} from "@/features/authentication/services/session";
import type { AuthOptions } from "next-auth";

import CredentialsProvider from "next-auth/providers/credentials";

const isProduction = process.env.NODE_ENV === "production";
const isTestEnv = process.env.NODE_ENV === "test";
const testCredentialsFlagEnabled =
  process.env.ENABLE_TEST_CREDENTIALS_PROVIDER === "true";
const csrfBypassFlagEnabled = process.env.DISABLE_CSRF_FOR_TESTING === "true";

if (isProduction && (testCredentialsFlagEnabled || csrfBypassFlagEnabled)) {
  throw new Error(
    "Unsafe authentication configuration: test credentials provider and CSRF bypass flags are forbidden when NODE_ENV === 'production'."
  );
}

// Strict unconditional guard: test Credentials provider is NEVER registered in production
// and is completely decoupled from DISABLE_CSRF_FOR_TESTING.
export const isTestCredentialsProviderEnabled =
  !isProduction && isTestEnv && testCredentialsFlagEnabled;

// Idempotently ensure the user has a default Watchlist collection.
async function ensureDefaultWatchlist(
  userId: unknown,
  dbSession?: mongoose.ClientSession
) {
  await Collection.findOneAndUpdate(
    { userId, isDefault: true },
    {
      $setOnInsert: {
        userId,
        name: "Watchlist",
        icon: "📺",
        description: "Your personal watchlist",
        isDefault: true,
      },
    },
    {
      upsert: true,
      returnDocument: "after",
      ...(dbSession ? { session: dbSession } : {}),
    }
  );
}

export const authOptions: AuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    }),
    ...(isTestCredentialsProviderEnabled
      ? [
          CredentialsProvider({
            name: "Credentials",
            credentials: {
              email: { label: "Email", type: "email" },
              password: { label: "Password", type: "password" },
            },
            async authorize(credentials) {
              if (!isTestCredentialsProviderEnabled || !credentials?.email) {
                return null;
              }

              await connectDB();

              const email = credentials.email.trim().toLowerCase();
              let existingUser = await User.findOne({ email });

              // Never allow test credentials to sign into or mutate a real user account.
              if (
                existingUser &&
                typeof existingUser.googleId === "string" &&
                !existingUser.googleId.startsWith("test-credentials-")
              ) {
                return null;
              }

              if (!existingUser) {
                existingUser = await User.create({
                  googleId: `test-credentials-${Date.now()}`,
                  name: "Test User",
                  email,
                  role: "user",
                  onboardingCompleted: true,
                });
              }

              return {
                id: existingUser._id.toString(),
                email: existingUser.email,
                name: existingUser.name,
                role: "user",
                onboardingCompleted: existingUser.onboardingCompleted,
              };
            },
          }),
        ]
      : []),
  ],

  session: {
    strategy: "jwt",
    maxAge: 7 * 24 * 60 * 60, // 7 days
  },
  
  cookies: {
    sessionToken: {
      name: process.env.NODE_ENV === "production" ? '__Secure-next-auth.session-token' : 'next-auth.session-token',
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === "production",
      },
    },
  },

  callbacks: {
    async signIn({ user, account, profile }: any) {
      if (account?.provider === "credentials") {
        return isTestCredentialsProviderEnabled;
      }

      if (account?.provider !== "google") {
        return false;
      }

      const googleId =
        typeof account.providerAccountId === "string"
          ? account.providerAccountId.trim()
          : "";
      const rawEmail =
        typeof profile?.email === "string"
          ? profile.email
          : typeof user?.email === "string"
            ? user.email
            : "";
      const email = rawEmail.trim().toLowerCase();
      const emailVerified = profile?.email_verified === true;

      if (!googleId || !email || !emailVerified) {
        console.warn("Google sign-in rejected: missing providerAccountId or unverified email");
        return false;
      }

      try {
        await connectDB();

        // 1. Primary authoritative lookup by Google's stable subject identifier
        const existingByGoogleId = await User.findOne({ googleId });

        if (existingByGoogleId) {
          if (existingByGoogleId.isActive === false) {
            return false;
          }

          existingByGoogleId.lastLogin = new Date();

          // Reconcile Google email change safely if no other account owns the new email
          if (existingByGoogleId.email !== email) {
            const emailConflict = await User.findOne({
              email,
              _id: { $ne: existingByGoogleId._id },
            });
            if (!emailConflict) {
              existingByGoogleId.email = email;
              existingByGoogleId.isVerified = true;
            }
          }

          await existingByGoogleId.save();
          // Repair missing default Watchlist on retry / partial initialization
          await ensureDefaultWatchlist(existingByGoogleId._id);
          user.id = existingByGoogleId._id.toString();
          user.email = existingByGoogleId.email;
          user.onboardingCompleted = existingByGoogleId.onboardingCompleted;
          user.role = existingByGoogleId.role || "user";
          return true;
        }

        // 2. Existing account with matching email but missing or different googleId:
        // Do NOT silently attach the Google session.
        const existingByEmail = await User.findOne({ email });

        if (existingByEmail) {
          if (existingByEmail.isActive === false) {
            return false;
          }

          // Reject if already bound to a different Google account
          if (existingByEmail.googleId && existingByEmail.googleId !== googleId) {
            console.warn(
              "Google sign-in rejected: email is already linked to a different Google account"
            );
            return false;
          }

          // Explicit policy required to link a verified legacy account with missing googleId
          const allowExplicitLegacyLink =
            process.env.ALLOW_VERIFIED_GOOGLE_ACCOUNT_LINKING === "true" &&
            existingByEmail.isVerified === true;

          if (!allowExplicitLegacyLink) {
            console.warn(
              "Google sign-in rejected: explicit account linking required for existing email"
            );
            return false;
          }

          const linked = await User.findOneAndUpdate(
            {
              _id: existingByEmail._id,
              $or: [{ googleId: { $exists: false } }, { googleId: null }, { googleId: "" }],
            },
            {
              $set: {
                googleId,
                isVerified: true,
                lastLogin: new Date(),
              },
            },
            { new: true }
          );

          if (!linked) {
            return false;
          }

          await ensureDefaultWatchlist(linked._id);
          user.id = linked._id.toString();
          user.email = linked.email;
          user.onboardingCompleted = linked.onboardingCompleted;
          user.role = linked.role || "user";
          return true;
        }

        // 3. New user: create User and default Watchlist atomically where supported,
        // with idempotent upsert fallback for standalone MongoDB deployments.
        let newUser: any;
        const canUseTransaction =
          typeof mongoose.startSession === "function" &&
          mongoose.connection?.readyState === 1;

        if (canUseTransaction) {
          const dbSession = await mongoose.startSession();
          try {
            await dbSession.withTransaction(async () => {
              const [created] = await User.create(
                [
                  {
                    googleId,
                    name: user.name,
                    email,
                    avatar: user.image,
                    isVerified: true,
                    onboardingCompleted: false,
                    lastLogin: new Date(),
                  },
                ],
                { session: dbSession }
              );
              newUser = created;
              await ensureDefaultWatchlist(created._id, dbSession);
            });
          } catch (txError: any) {
            const msg = String(txError?.message || "");
            const unsupportedTx =
              txError?.code === 20 ||
              /Transaction numbers are only allowed on a replica set/i.test(msg);
            if (!unsupportedTx) throw txError;
            newUser = await User.create({
              googleId,
              name: user.name,
              email,
              avatar: user.image,
              isVerified: true,
              onboardingCompleted: false,
              lastLogin: new Date(),
            });
            await ensureDefaultWatchlist(newUser._id);
          } finally {
            await dbSession.endSession();
          }
        } else {
          newUser = await User.create({
            googleId,
            name: user.name,
            email,
            avatar: user.image,
            isVerified: true,
            onboardingCompleted: false,
            lastLogin: new Date(),
          });
          await ensureDefaultWatchlist(newUser._id);
        }

        user.id = newUser._id.toString();
        user.email = email;
        user.onboardingCompleted = false;
        user.role = "user";

        return true;
      } catch (error) {
        console.error("SIGNIN ERROR:", error);
        return false;
      }
    },

    async jwt({ token, user }: any) {
      if (user) {
        // Initial sign in: attach persistent server-generated session identity and version.
        await connectDB();
        const dbUser = (await User.findById(user.id)
          .select("onboardingCompleted role isActive sessionVersion")
          .lean()) as any;

        if (!dbUser || dbUser.isActive === false) {
          throw new Error("Account is inactive or not found");
        }

        const sessionVersion = normalizeSessionVersion(dbUser.sessionVersion);
        if (dbUser.sessionVersion == null) {
          await User.updateOne(
            { _id: dbUser._id, sessionVersion: { $exists: false } },
            { $set: { sessionVersion } }
          );
        }

        // Read the device ID cookie issued by the client (when in a request scope)
        // so the persistent SessionRecord is bound to this device from creation.
        let deviceId: string | null = null;
        try {
          const { cookies } = await import("next/headers");
          const cookieStore = await cookies();
          deviceId = sanitizeDeviceId(cookieStore.get("mf_device_id")?.value);
        } catch {
          // Outside a Next.js request scope (e.g. unit tests) — device binding occurs on POST /api/devices
        }

        // Fail closed: if SessionRecord persistence fails, do not issue an unbacked JWT.
        const sessionRecord = await createSessionRecord({
          userId: user.id,
          sessionVersion,
          deviceId,
          existingSessionId:
            typeof token.sessionId === "string" ? token.sessionId : undefined,
        });

        token.email = user.email;
        token.id = user.id;
        token.onboardingCompleted = dbUser.onboardingCompleted;
        token.role = isAdminEmail(user.email) ? "admin" : "user";
        token.verifiedProfiles = [];
        token.sessionId = sessionRecord.sessionId;
        token.sessionVersion = sessionVersion;
        token.revoked = false;
        return token;
      }

      // Subsequent requests: validate against persistent DB state (fail closed).
      if (token.revoked) {
        return {
          ...token,
          id: "",
          sessionId: "",
          sessionVersion: 0,
          revoked: true,
        };
      }

      const validation = await validateSession({
        userId: token.id,
        sessionId: token.sessionId,
        sessionVersion: token.sessionVersion,
        exp: token.exp,
      });

      if (!validation.valid) {
        return {
          ...token,
          id: "",
          sessionId: "",
          sessionVersion: 0,
          revoked: true,
        };
      }

      token.onboardingCompleted = validation.user.onboardingCompleted;
      token.role = isAdminEmail(token.email || validation.user.email) ? "admin" : "user";
      token.sessionVersion = validation.sessionVersion;
      token.revoked = false;
      return token;
    },

    async session({ session, token }: any) {
      if (
        !token ||
        token.revoked === true ||
        !token.id ||
        !token.sessionId ||
        !token.sessionVersion
      ) {
        return {
          ...session,
          user: undefined,
        };
      }

      if (session.user) {
        session.user.email = token.email;
        session.user.id = token.id;
        session.user.onboardingCompleted = token.onboardingCompleted;
        session.user.role = token.role === "admin" ? "admin" : "user";
        session.user.verifiedProfiles = token.verifiedProfiles || [];
      }
      return session;
    },

    async redirect({ url, baseUrl }: any) {
      if (url.startsWith("/")) return `${baseUrl}${url}`;
      else if (new URL(url).origin === baseUrl) return url;
      return baseUrl;
    },
  },

  events: {
    async signOut({ token }: any) {
      try {
        await revokeSingleSession({
          userId: token?.id,
          sessionId: token?.sessionId,
          reason: "signout",
        });
      } catch (error) {
        console.error("Failed to revoke SessionRecord on signOut:", error);
      }
    },
  },

  pages: {
    // Retain default sign in behavior
  },

  secret: process.env.NEXTAUTH_SECRET,
  
  logger: {
    error(code, ...message) {
      if (code === 'JWT_SESSION_ERROR') {
        return;
      }
      console.error(code, ...message);
    },
    warn(code, ...message) {
      console.warn(code, ...message);
    },
    debug(code, ...message) {}
  },
};

const handler = NextAuth(authOptions);
export { handler as GET, handler as POST };
