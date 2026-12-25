export interface AuthUser {
  id: string;
  email: string;
  name?: string;
  image?: string | null;
}

let cachedToken: string | null = null;
let cachedTokenExp = 0;

function parseJwtExp(token: string): number {
  try {
    const payload = token.split(".")[1];
    if (!payload) return 0;
    const decoded = JSON.parse(
      atob(payload.replace(/-/g, "+").replace(/_/g, "/"))
    );
    return typeof decoded.exp === "number" ? decoded.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

export function clearCachedToken() {
  cachedToken = null;
  cachedTokenExp = 0;
}

export async function getAuthToken(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  if (cachedToken && Date.now() < cachedTokenExp - 60_000) {
    return cachedToken;
  }
  try {
    const res = await fetch("/api/auth/token", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
    });
    if (!res.ok) {
      clearCachedToken();
      return null;
    }
    const data = await res.json();
    const token =
      typeof data?.token === "string"
        ? data.token
        : typeof data?.data?.token === "string"
          ? data.data.token
          : null;
    if (token) {
      cachedToken = token;
      cachedTokenExp = parseJwtExp(token) || Date.now() + 10 * 60_000;
    }
    return token;
  } catch {
    return null;
  }
}

export async function getSession(): Promise<AuthUser | null> {
  try {
    const res = await fetch("/api/auth/get-session", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.user || data?.session?.user || null;
  } catch {
    return null;
  }
}

export async function signInEmail(
  email: string,
  password: string
): Promise<{ user?: AuthUser; error?: string }> {
  clearCachedToken();
  const res = await fetch("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { error: data?.message || data?.error || "Invalid email or password" };
  }
  return { user: data?.user };
}

export async function signUpEmail(
  name: string,
  email: string,
  password: string
): Promise<{ user?: AuthUser; error?: string }> {
  clearCachedToken();
  const res = await fetch("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ name, email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      error: data?.message || data?.error || "Unable to create account",
    };
  }
  return { user: data?.user };
}

export async function signOutUser(): Promise<void> {
  clearCachedToken();
  await fetch("/api/auth/sign-out", {
    method: "POST",
    credentials: "include",
  }).catch(() => {});
}
