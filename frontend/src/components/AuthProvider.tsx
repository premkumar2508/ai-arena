"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import {
  getSession,
  signOutUser,
  type AuthUser,
} from "@/lib/auth";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  authEnabled: boolean;
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  authEnabled: false,
  refreshSession: async () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authEnabled, setAuthEnabled] = useState(false);

  const isAuthPage = pathname.startsWith("/auth");

  const refreshSession = async () => {
    try {
      const [status, currentUser] = await Promise.all([
        api.getStatus().catch(() => null),
        getSession(),
      ]);
      const enabled = Boolean(status?.auth_enabled);
      setAuthEnabled(enabled);
      setUser(currentUser);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!loading && authEnabled && !user && !isAuthPage) {
      router.replace("/auth/sign-in");
    }
  }, [loading, authEnabled, user, isAuthPage, router]);

  const signOut = async () => {
    await signOutUser();
    setUser(null);
    router.replace("/auth/sign-in");
  };

  if (loading && !isAuthPage) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg text-sm text-muted">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-accent" /> Loading AI
        Arena...
      </div>
    );
  }

  return (
    <AuthContext.Provider
      value={{ user, loading, authEnabled, refreshSession, signOut }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
