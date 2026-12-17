import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { countryAccessResponse } from "./lib/country-access";

const OAUTH_PROJECT_ID = "lovp_3py0r2nv2k88ft4qdte4bvspfn";

const OAUTH_RETURN_ORIGINS = new Set([
  "https://www.theheroesagency.org",
  "https://theheroesagency.org",
  "https://theheroesagency.lovable.app",
]);

/** Sign-in may only return to this site, never to an address a caller supplies. */
export function isAllowedOAuthReturn(redirect: string, requestOrigin: string): boolean {
  try {
    const origin = new URL(redirect).origin;
    return origin === requestOrigin || OAUTH_RETURN_ORIGINS.has(origin);
  } catch {
    return false;
  }
}

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

function preventSharedHtmlCaching(response: Response): Response {
  if (!(response.headers.get("content-type") ?? "").includes("text/html")) return response;

  const headers = new Headers(response.headers);
  headers.set("cache-control", "private, no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const blocked = countryAccessResponse(request);
    if (blocked) return blocked;

    // Google sign-in starts at /~oauth/initiate. Lovable hosting answers it at the edge,
    // but other hosts (the custom domain) reach this worker, so forward it to the broker.
    const url = new URL(request.url);
    if (url.pathname === "/~oauth/initiate") {
      const redirect = url.searchParams.get("redirect_uri");
      if (redirect !== null && !isAllowedOAuthReturn(redirect, url.origin)) {
        return new Response("Invalid redirect", { status: 400, headers: { "cache-control": "no-store" } });
      }
      const target = new URL("https://oauth.lovable.app/initiate");
      url.searchParams.forEach((v, k) => target.searchParams.set(k, v));
      target.searchParams.set("project_id", OAUTH_PROJECT_ID);
      return new Response(null, { status: 302, headers: { location: target.toString(), "cache-control": "no-store" } });
    }

    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      const normalizedResponse = await normalizeCatastrophicSsrResponse(response);
      return preventSharedHtmlCaching(normalizedResponse);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
