import { NextRequest, NextResponse } from "next/server";

const NEON_AUTH_BASE_URL = (process.env.NEON_AUTH_BASE_URL || "").replace(
  /\/+$/,
  ""
);

async function proxy(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  if (!NEON_AUTH_BASE_URL) {
    return NextResponse.json(
      { error: "NEON_AUTH_BASE_URL is not configured on the frontend server." },
      { status: 503 }
    );
  }

  const { path } = await context.params;
  const subPath = (path || []).join("/");
  const targetUrl = `${NEON_AUTH_BASE_URL}/${subPath}${req.nextUrl.search}`;

  const headers = new Headers();
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  const cookie = req.headers.get("cookie");
  if (cookie) headers.set("cookie", cookie);
  const authorization = req.headers.get("authorization");
  if (authorization) headers.set("authorization", authorization);
  const origin =
    req.headers.get("origin") ||
    (req.headers.get("x-forwarded-host")
      ? `${req.headers.get("x-forwarded-proto") || "https"}://${req.headers.get("x-forwarded-host")}`
      : req.nextUrl.origin);
  headers.set("origin", origin);

  const init: RequestInit = {
    method: req.method,
    headers,
    redirect: "manual",
    cache: "no-store",
  };
  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = await req.text();
  }

  const upstream = await fetch(targetUrl, init);
  const body = await upstream.arrayBuffer();

  const resHeaders = new Headers();
  const upCT = upstream.headers.get("content-type");
  if (upCT) resHeaders.set("content-type", upCT);
  const upLocation = upstream.headers.get("location");
  if (upLocation) resHeaders.set("location", upLocation);
  const setAuthJwt = upstream.headers.get("set-auth-jwt");
  if (setAuthJwt) resHeaders.set("set-auth-jwt", setAuthJwt);

  const isLocalHttp =
    req.nextUrl.protocol === "http:" &&
    (req.nextUrl.hostname === "localhost" ||
      req.nextUrl.hostname === "127.0.0.1");

  const getSetCookie = (
    upstream.headers as Headers & { getSetCookie?: () => string[] }
  ).getSetCookie;
  const cookies = typeof getSetCookie === "function"
    ? getSetCookie.call(upstream.headers)
    : upstream.headers.get("set-cookie")
      ? [upstream.headers.get("set-cookie")!]
      : [];

  for (const raw of cookies) {
    let rewritten = raw.replace(/;\s*Domain=[^;]+/gi, "");
    if (isLocalHttp) {
      rewritten = rewritten.replace(/;\s*Secure/gi, "");
    }
    resHeaders.append("set-cookie", rewritten);
  }

  return new NextResponse(body, {
    status: upstream.status,
    headers: resHeaders,
  });
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as DELETE, proxy as PATCH };
