"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { Clock, Loader2, LogOut, RefreshCw, ShieldX } from "lucide-react";
import { api } from "@/lib/api";
import {
  getSession,
  signOutUser,
  type AuthUser,
} from "@/lib/auth";

type ApprovalStatus = "approved" | "pending" | "rejected";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  authEnabled: boolean;
  approvalStatus: ApprovalStatus;
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  authEnabled: false,
  approvalStatus: "approved",
  refreshSession: async () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingApproval, setCheckingApproval] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [approvalStatus, setApprovalStatus] =
    useState<ApprovalStatus>("approved");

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

      if (enabled && currentUser) {
        const me = await api.getMe().catch(() => null);
        if (me?.approval_status) {
          setApprovalStatus(me.approval_status);
        }
      } else {
        setApprovalStatus("approved");
      }
    } finally {
      setLoading(false);
      setCheckingApproval(false);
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
    setApprovalStatus("approved");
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

  if (
    !loading &&
    authEnabled &&
    user &&
    !isAuthPage &&
    approvalStatus !== "approved"
  ) {
    const isRejected = approvalStatus === "rejected";
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-bg px-4 py-8">
        <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-8 text-center shadow-2xl">
          <img
            src="/prem-logo.jpg"
            alt="PREM logo"
            className="mx-auto mb-4 h-16 w-auto rounded-2xl bg-white object-contain p-1.5 shadow-md"
          />
          <div
            className={`mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl ${
              isRejected
                ? "bg-rose-500/15 text-rose-400"
                : "bg-amber-500/15 text-amber-400"
            }`}
          >
            {isRejected ? (
              <ShieldX className="h-6 w-6" />
            ) : (
              <Clock className="h-6 w-6" />
            )}
          </div>
          <h1 className="text-xl font-bold">
            {isRejected ? "Access Not Approved" : "Waiting for Admin Approval"}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            {isRejected
              ? `Your account (${user.email}) was declined access by the administrator.`
              : `Thanks for signing up, ${user.name || user.email}! An approval email has been sent to the administrator. Once approved, click below to enter AI ARENA.`}
          </p>

          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            {!isRejected && (
              <button
                onClick={() => {
                  setCheckingApproval(true);
                  refreshSession();
                }}
                disabled={checkingApproval}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2.5 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${checkingApproval ? "animate-spin" : ""}`}
                />
                Check Approval Status
              </button>
            )}
            <button
              onClick={signOut}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-surface-2 px-4 py-2.5 text-xs font-medium text-muted hover:text-text"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
          </div>
        </div>
        <footer className="mt-6 text-center text-[11px] text-muted">
          © 2026 Premkumar. All rights reserved.
        </footer>
      </div>
    );
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authEnabled,
        approvalStatus,
        refreshSession,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
