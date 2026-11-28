import { cache } from "react"
import { getServerSession, NextAuthOptions } from "next-auth"
import GoogleProvider from "next-auth/providers/google"
import CredentialsProvider from "next-auth/providers/credentials"
import { PrismaAdapter } from "@auth/prisma-adapter"
import prisma from "@/lib/prisma"
import { Adapter } from "next-auth/adapters"

// Short-lived in-memory cache (15s TTL) to eliminate redundant Neon DB queries
// on every getServerSession(authOptions) call across rapid server actions.
const AUTH_USER_CACHE_TTL_MS = 15_000;
const authUserSessionCache = new Map<
  string,
  {
    expiresAt: number;
    user: {
      id: string;
      name: string | null;
      email: string | null;
      role: string;
      image: string | null;
      departments: { id: string; name: string }[];
    } | null;
  }
>();

export function invalidateAuthUserCache(userId?: string) {
  if (userId) {
    authUserSessionCache.delete(userId);
  } else {
    authUserSessionCache.clear();
  }
}

export const authOptions: NextAuthOptions = {
  adapter: PrismaAdapter(prisma) as Adapter,
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID as string,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
      allowDangerousEmailAccountLinking: true,
    }),
    ...(process.env.NODE_ENV !== "production"
      ? [
          CredentialsProvider({
            id: "dev-credentials",
            name: "Dev Fast-Login",
            credentials: {
              email: { label: "Email", type: "text" },
            },
            async authorize(credentials) {
              if (process.env.NODE_ENV === "production") return null;
              if (!credentials?.email) return null;
              const email = credentials.email.toLowerCase().trim();
              const user = await prisma.user.findUnique({
                where: { email },
                include: { departments: true },
              });
              if (!user) return null;
              return {
                id: user.id,
                name: user.name,
                email: user.email,
                image: user.image,
                role: user.role,
              };
            },
          }),
        ]
      : []),
  ],
  pages: {
    signIn: '/',
    error: '/auth/error',
  },
  session: {
    strategy: "jwt",
  },
  callbacks: {
    async signIn({ user, account }) {
      if (account?.provider === "dev-credentials") {
        return process.env.NODE_ENV !== "production";
      }

      if (!user.email) return false;
      const email = user.email.toLowerCase();
      
      if (email === "weglobal.server@gmail.com") return true;
      
      const existingUser = await prisma.user.findUnique({ where: { email } });
      if (!existingUser) return false; // Access Denied - not whitelisted
      
      return true;
    },
    async jwt({ token, user, trigger, session }) {
      if (trigger === "update") {
        if (token.sub) invalidateAuthUserCache(token.sub);
        if (session?.image) {
          token.picture = session.image;
        }
      }
      
      // Check database (with 15s memory cache) to ensure user still exists and email matches
      if (token.sub) {
        const now = Date.now();
        const cached = trigger !== "update" ? authUserSessionCache.get(token.sub) : undefined;
        let dbUser = cached && cached.expiresAt > now ? cached.user : undefined;

        if (dbUser === undefined) {
          dbUser = await prisma.user.findUnique({
            where: { id: token.sub },
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
              image: true,
              departments: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          });
          authUserSessionCache.set(token.sub, {
            expiresAt: now + AUTH_USER_CACHE_TTL_MS,
            user: dbUser,
          });
        }

        // If user was deleted or email was changed by admin, invalidate session
        if (!dbUser || (token.email && dbUser.email && token.email.toLowerCase() !== dbUser.email.toLowerCase())) {
          authUserSessionCache.delete(token.sub);
          return { ...token, exp: 0, sub: undefined, error: "SessionInvalidated" };
        }

        // Sync latest role, departments, and basic info
        token.name = dbUser.name;
        token.role = dbUser.role;
        token.departments = dbUser.departments.map((d: { name: string }) => d.name);
        token.departmentIds = dbUser.departments.map((d: { id: string }) => d.id);
        token.picture = dbUser.image;
      }

      if (user) {
        // Auto-promote weglobal.server@gmail.com to ADMIN if needed
        if (user.email === "weglobal.server@gmail.com") {
           await prisma.user.update({
             where: { id: user.id },
             data: { role: "ADMIN" }
           });
           invalidateAuthUserCache(user.id);
           token.role = "ADMIN";
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (!token.sub || token.error === "SessionInvalidated") {
        return { ...session, error: "SessionInvalidated" }; // Pass error to client to force signOut
      }

      if (session.user) {
        session.user.id = token.sub as string;
        session.user.name = token.name as string;
        session.user.role = token.role as string;
        session.user.departments = (token.departments as string[]) || [];
        session.user.departmentIds = (token.departmentIds as string[]) || [];
        session.user.image = token.picture as string | null | undefined;
      }
      return session;
    }
  }
}

/**
 * Per-request deduplicated session reader (`React.cache`).
 * Prevents RootLayout + Page + nested server helpers from running JWT decoding
 * and auth callbacks repeatedly within the same HTTP request.
 */
export const getCachedServerSession = cache(async () => {
  return getServerSession(authOptions);
});
