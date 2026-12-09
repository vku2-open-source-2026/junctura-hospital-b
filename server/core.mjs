// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { AsyncLocalStorage } from "node:async_hooks";
import { createJuncturaClient } from "@junctura/server-client";

// Codes Core uses for refusals an application can report to its own caller.
export const CORE_ERROR_CODES = new Set([
  "app_access_unavailable", "capability_not_granted", "consent_expired", "consent_missing",
  "consent_revoked", "delegation_not_allowed", "execution_pending_reconciliation",
  "identity_unavailable", "idempotency_key_reused", "insufficient_role", "invalid_cursor",
  "invalid_query", "invalid_token", "limit_exceeded", "not_assigned_to_app", "not_found",
  "operator_required", "precondition_failed", "precondition_required", "quota_exceeded",
  "rate_limited", "record_archived", "resource_conflict", "schema_violation", "task_already_completed",
  "task_claimed", "task_conflict", "task_group_required", "tenant_required", "unique_key_conflict",
  "unit_mismatch", "verified_subject_required", "workflow_unit_required", "workflow_unavailable",
  "write_forbidden",
]);

export const isCoreError = error => error && typeof error === "object" &&
  Number.isInteger(error.status) && error.status >= 400 && error.status < 600 &&
  typeof error.code === "string" && CORE_ERROR_CODES.has(error.code);

const userDataRoute = pathname => /^\/v2\/(?:data(?:[/:-]|$)|objects(?:\/|$))/.test(pathname);
const serviceTokenRoute = "/identity/realms/junctura/protocol/openid-connect/token";
const executionRoute = pathname => /^\/v1\/capability-executions(?:\/[0-9a-f-]{36})?$/.test(pathname);
const workflowRoute = (pathname, method) => pathname === "/v1/workflows/executions"
  ? method === "GET" || method === "POST"
  : pathname === "/v1/workflows/executions:aggregate" ||
    (method === "GET" && /^\/v1\/workflows\/executions\/[^/]+(?:\/history)?$/.test(pathname));
// 0.3 keeps workflow task inbox/claim/complete and definitions on the signed-in
// login or the enrolled backend, never on the short-lived delegated bearer.
const loginRoute = (pathname, method) => /^\/v1\/workflows\/tasks(?:\/|$)/.test(pathname) ||
  (method === "GET" && /^\/v1\/workflows\/executions\/[^/]+$/.test(pathname)) ||
  (method === "POST" && /^\/v1\/workflows\/executions\/[^/]+\/complete$/.test(pathname));

function claims(token) {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

function expired(token, now) {
  const exp = claims(token)?.exp;
  return Number.isFinite(exp) && exp * 1000 <= now;
}

/**
 * Wraps the enrolled backend SDK with the 0.3 delegated bearer. While a verified
 * user request runs, record/object, capability and workflow execution calls use
 * `POST /v1/token-exchange`; workflow inbox and completion use the verified login
 * bearer directly; management calls keep the enrolled backend bearer. A failed
 * exchange is returned to the caller as a Core refusal, never downgraded to the
 * backend identity.
 */
export function createCoreAccess({ config, fetcher = fetch, now = Date.now, maxClients = 128, timeoutMs = 5000 }) {
  if (!config.junctura) return Object.freeze({ client: null, service: null, runAsUser: (_token, work) => work(), runAsProvider: work => work() });
  const base = new URL(config.junctura.baseUrl);
  const service = createJuncturaClient({ ...config.junctura, timeoutMs, fetcher });
  const storage = new AsyncLocalStorage();
  const clients = new Map();
  const provider = createJuncturaClient({ ...config.junctura, timeoutMs, fetcher: (input, init) => {
    const url = new URL(input);
    if (config.unit && url.origin === base.origin && url.pathname === serviceTokenRoute) {
      // Request the optional Keycloak scope only for provider data reads.
      const body = new URLSearchParams(init.body);
      body.set("scope", "hospital-data-unit");
      return fetcher(input, { ...init, body });
    }
    if (url.origin === base.origin && userDataRoute(url.pathname)) {
      // Keycloak selects the service account's unit. Treat a misconfigured
      // credential as unavailable instead of reporting an absent record.
      const token = /^Bearer (\S+)$/.exec(new Headers(init?.headers).get("authorization") ?? "")?.[1];
      if (claims(token)?.junctura_unit !== config.unit)
        return Response.json({ error: "unit_mismatch" }, { status: 503 });
    }
    return fetcher(input, init);
  } });

  function delegatedClient(subjectToken) {
    let delegated, pending;
    const exchange = async serviceToken => {
      // The login token can expire while the SDK obtains its backend bearer.
      if (expired(subjectToken, now())) {
        throw Object.assign(new Error("invalid_token"), { status: 401, code: "invalid_token" });
      }
      const response = await fetcher(new URL("/v1/token-exchange", base), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
        headers: { authorization: `Bearer ${serviceToken}`, "content-type": "application/json" },
        body: JSON.stringify({ subjectToken }),
      });
      let body;
      try { body = await response.json(); } catch { body = null; }
      if (!response.ok) {
        const code = typeof body?.error === "string" && CORE_ERROR_CODES.has(body.error) ? body.error : "delegation_not_allowed";
        throw Object.assign(new Error(code), { status: response.status, code });
      }
      if (typeof body?.access_token !== "string" || !body.access_token ||
          String(body.token_type).toLowerCase() !== "bearer" ||
          !Number.isInteger(body.expires_in) || body.expires_in < 1 || body.expires_in > 60) {
        throw Object.assign(new Error("identity_unavailable"), { status: 502, code: "identity_unavailable" });
      }
      return { value: body.access_token, until: now() + Math.max(1, body.expires_in - 5) * 1000 };
    };
    const delegatedFetch = async (input, init = {}) => {
      const url = new URL(input);
      const method = String(init.method ?? "GET").toUpperCase();
      if (url.origin !== base.origin || !/^\/v[12]\//.test(url.pathname)) return fetcher(input, init);
      const headers = new Headers(init.headers);
      if (loginRoute(url.pathname, method)) {
        headers.set("authorization", `Bearer ${subjectToken}`);
      } else if (userDataRoute(url.pathname) || executionRoute(url.pathname) || workflowRoute(url.pathname, method)) {
        const serviceToken = /^Bearer (\S+)$/.exec(headers.get("authorization") ?? "")?.[1];
        if (!serviceToken) throw new Error("enrolled backend bearer required");
        if (!delegated || delegated.until <= now()) {
          pending ??= exchange(serviceToken);
          try { delegated = await pending; }
          catch (error) {
            // Never downgrade a user operation to the enrolled backend when Core
            // refuses the delegation: missing assignment/unit must stay denied.
            // The SDK maps thrown fetch errors to a generic gateway failure; a
            // structured response keeps the 0.3 error code and status.
            return Response.json({ error: error.code ?? "delegation_not_allowed" },
              { status: Number.isInteger(error.status) ? error.status : 503 });
          }
          finally { pending = undefined; }
        }
        headers.set("authorization", `Bearer ${delegated.value}`);
      }
      return fetcher(url, { ...init, headers });
    };
    return createJuncturaClient({ ...config.junctura, timeoutMs, fetcher: delegatedFetch });
  }

  function clientFor(subjectToken) {
    const at = now();
    const cached = clients.get(subjectToken);
    if (cached && cached.until > at) return cached.client;
    const client = delegatedClient(subjectToken);
    clients.set(subjectToken, { client, until: expired(subjectToken, at) ? at : at + 300_000 });
    while (clients.size > maxClients) clients.delete(clients.keys().next().value);
    return client;
  }

  const client = new Proxy({}, {
    get(_target, property) {
      const active = storage.getStore();
      const target = active ?? service;
      if (property === "createRecord") {
        return (collection, data, idempotencyKey) => idempotencyKey === undefined
          ? target.createRecord(collection, data)
          : target.request(`/v2/data/${encodeURIComponent(collection)}`, {
            method: "POST", json: { data }, idempotencyKey,
          }).then(response => response.json());
      }
      const value = target[property];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  return Object.freeze({
    client,
    service,
    runAsUser(subjectToken, work) { return storage.run(clientFor(subjectToken), work); },
    runAsProvider(work) { return storage.run(provider, work); },
  });
}
