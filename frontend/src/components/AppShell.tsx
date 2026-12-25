"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Activity,
  AudioLines,
  BarChart3,
  Bot,
  ChevronLeft,
  ChevronRight,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import { useTheme } from "./ThemeProvider";
import { useAuth } from "./AuthProvider";
import { api } from "@/lib/api";
import type { SystemStatus } from "@/lib/types";

const navItems = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/live", label: "Live Conversations", icon: Activity },
  { href: "/voice", label: "Voice Call", icon: AudioLines },
  { href: "/conversations/new", label: "Create Conversation", icon: Plus },
  { href: "/agents", label: "Agent Studio", icon: Bot },
  { href: "/history", label: "Conversation History", icon: History },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const { user, authEnabled, isAdmin, signOut } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [status, setStatus] = useState<SystemStatus | null>(null);

  useEffect(() => {
    api
      .getStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  const visibleNav = isAdmin
    ? [...navItems, { href: "/admin", label: "Admin Console", icon: ShieldCheck }]
    : navItems;

  const currentTitle =
    visibleNav.find((i) =>
      i.href === "/" ? pathname === "/" : pathname.startsWith(i.href)
    )?.label || "Live Conversation Room";

  if (pathname.startsWith("/auth")) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen bg-bg text-text">
      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-screen flex-col border-r border-border bg-surface transition-all duration-200 lg:sticky lg:top-0 lg:shrink-0 ${
          collapsed ? "w-[72px]" : "w-64"
        } ${mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
      >
        {/* Logo */}
        <div className="flex h-16 items-center justify-between border-b border-border px-4">
          <Link href="/" className="flex items-center gap-2.5 overflow-hidden">
            <img
              src="/prem-logo.jpg"
              alt="PREM logo"
              className="h-10 w-10 shrink-0 rounded-xl bg-white object-contain p-0.5 shadow-lg shadow-blue-500/10"
            />
            {!collapsed && (
              <div className="leading-tight">
                <div className="text-sm font-bold tracking-wider">AI ARENA</div>
                <div className="text-[10px] text-muted">Multi-Agent Studio</div>
              </div>
            )}
          </Link>
          <button
            onClick={() => setMobileOpen(false)}
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? "bg-gradient-to-r from-blue-500/15 to-violet-500/10 text-accent border border-blue-500/20"
                    : "text-muted hover:bg-surface-2 hover:text-text border border-transparent"
                }`}
                title={collapsed ? item.label : undefined}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        {/* Bottom Status */}
        <div className="border-t border-border p-3 space-y-2">
          {!collapsed && (
            <div className="rounded-lg border border-border bg-surface-2 p-2.5 text-xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-muted">Gemini API</span>
                <span
                  className={`flex items-center gap-1 font-medium ${
                    status?.gemini_configured
                      ? "text-emerald-400"
                      : "text-amber-400"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      status?.gemini_configured
                        ? "bg-emerald-400"
                        : "bg-amber-400"
                    }`}
                  />
                  {status?.gemini_configured ? "Ready" : "Key needed"}
                </span>
              </div>
              <div className="truncate text-[11px] text-muted">
                {status?.gemini_model || "gemini-3.5-flash-lite"}
              </div>
            </div>
          )}

          {!collapsed && user && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 p-2.5 text-xs">
              <div className="min-w-0">
                <div className="truncate font-semibold">
                  {user.name || "User"}
                </div>
                <div className="truncate text-[10px] text-muted">
                  {user.email}
                </div>
              </div>
              <button
                onClick={signOut}
                className="shrink-0 rounded-md p-1.5 text-muted hover:bg-rose-500/10 hover:text-rose-400"
                title="Sign out"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {!collapsed && !user && authEnabled && (
            <Link
              href="/auth/sign-in"
              className="block w-full rounded-lg border border-blue-500/30 bg-blue-500/10 py-1.5 text-center text-xs font-medium text-blue-400 hover:bg-blue-500/20"
            >
              Sign In
            </Link>
          )}

          <button
            onClick={() => setCollapsed(!collapsed)}
            className="hidden w-full items-center justify-center rounded-lg border border-border py-1.5 text-xs text-muted hover:bg-surface-2 hover:text-text lg:flex"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <>
                <ChevronLeft className="mr-1 h-4 w-4" /> Collapse
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border bg-surface/80 px-4 backdrop-blur-md lg:px-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-2 text-muted hover:bg-surface-2 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="text-sm font-semibold lg:text-base">{currentTitle}</h1>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="hidden items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-1.5 text-xs text-muted md:flex">
              <Search className="h-3.5 w-3.5" />
              <span>Search arena...</span>
            </div>

            <div className="hidden items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-1 text-xs sm:flex">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  status?.database_connected
                    ? "bg-emerald-400"
                    : "bg-rose-400"
                }`}
              />
              <span className="text-muted">
                {status?.database_connected ? "DB Connected" : "DB Offline"}
              </span>
            </div>

            <button
              onClick={toggleTheme}
              className="rounded-lg border border-border bg-surface-2 p-2 text-muted transition-colors hover:text-text"
              aria-label="Toggle theme"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            <Link
              href="/conversations/new"
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:opacity-95"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New Arena</span>
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6">{children}</main>
        <footer className="border-t border-border px-4 py-3 text-center text-[11px] text-muted lg:px-6">
          © 2026 Premkumar. All rights reserved.
        </footer>
      </div>
    </div>
  );
}
