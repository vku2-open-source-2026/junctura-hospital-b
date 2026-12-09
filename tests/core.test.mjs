// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { createCoreAccess, isCoreError } from "../server/core.mjs";

const baseUrl = "https://core.example.test";
const key = "11111111-1111-4111-8111-111111111111";

function fixture({ exchangeStatus = 200, exchangeCode = "not_assigned_to_app", serviceToken = "service-token", providerToken = serviceToken, unit, now } = {}) {
  const calls = [];
  const fetcher = async (input, init = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    calls.push({ path: url.pathname, method: init.method ?? "GET", headers, body: init.body });
    if (url.pathname.endsWith("/protocol/openid-connect/token")) {
      const token = init.body.get("scope") === "hospital-data-unit" ? providerToken : serviceToken;
      return Response.json({ access_token: token, token_type: "Bearer", expires_in: 300 });
    }
    if (url.pathname === "/v1/token-exchange") {
      if (exchangeStatus !== 200) return Response.json({ error: exchangeCode }, { status: exchangeStatus });
      return Response.json({ access_token: "delegated-token", token_type: "Bearer", expires_in: 60 });
    }
    return Response.json({ id: url.pathname.split("/").at(-1), items: [] });
  };
  const core = createCoreAccess({ config: { unit, junctura: { baseUrl, clientId: "health-hospital-b", clientSecret: "private" } }, fetcher, now });
  return { core, calls };
}

test("provider data reads require the configured service-account unit", async () => {
  const unitToken = unit => `header.${Buffer.from(JSON.stringify({ junctura_unit: unit })).toString("base64url")}.signature`;
  for (const [unit, dataToken, allowed] of [
    ["benh-vien-x", unitToken("benh-vien-x"), true],
    ["benh-vien-x", unitToken("other-unit"), false],
    ["benh-vien-x", "service-token", false],
    [undefined, "service-token", true],
  ]) {
    const { core, calls } = fixture({ unit, providerToken: dataToken });
    await core.service.request("/v1/capability-authorizations/introspect");
    assert.equal(calls.at(-1).headers.get("authorization"), "Bearer service-token");
    const verify = core.runAsProvider(() => core.client.request("/v2/data/prescriptions"));
    if (allowed) await verify;
    else await assert.rejects(verify, { status: 503, code: "unit_mismatch" });
    const reads = calls.filter(call => call.path === "/v2/data/prescriptions");
    assert.deepEqual(reads.map(call => call.headers.get("authorization")),
      allowed ? [`Bearer ${dataToken}`] : []);
    assert.deepEqual(calls.filter(call => call.path.endsWith("/protocol/openid-connect/token"))
      .map(call => call.body.get("scope")), [null, unit ? "hospital-data-unit" : null]);
    await core.runAsUser("login-token", () => core.client.getRecord("prescriptions", "one"));
    assert.equal(calls.at(-1).headers.get("authorization"), "Bearer delegated-token");
  }
});

test("user data and workflow execution calls use the exchanged 0.3 bearer", async () => {
  const { core, calls } = fixture();
  await core.service.getRecord("notes", "service");
  assert.equal(calls.at(-1).headers.get("authorization"), "Bearer service-token");

  await core.runAsUser("login-token", async () => {
    await core.client.getRecord("notes", "one");
    await core.client.request("/v1/workflows/executions/exec-1");
    await core.client.createRecord("notes", { kind: "test" }, key);
    await core.client.request("/v1/workflows/tasks?definitionKey=hospital_intake&limit=100");
    await core.client.request("/v1/capabilities");
  });
  const exchanges = calls.filter(call => call.path === "/v1/token-exchange");
  assert.equal(exchanges.length, 1);
  assert.equal(exchanges[0].headers.get("authorization"), "Bearer service-token");
  assert.deepEqual(JSON.parse(exchanges[0].body), { subjectToken: "login-token" });

  const data = calls.filter(call => call.path.startsWith("/v2/data/") && call.headers.get("authorization") === "Bearer delegated-token");
  assert.equal(data.length, 2);
  assert.equal(data.at(-1).headers.get("idempotency-key"), key);
  // Core 0.3 reads a workflow execution with the signed-in login, like the task inbox.
  assert.equal(calls.find(call => call.path === "/v1/workflows/executions/exec-1").headers.get("authorization"), "Bearer login-token");
  assert.equal(calls.find(call => call.path === "/v1/workflows/tasks").headers.get("authorization"), "Bearer login-token");
  assert.equal(calls.at(-1).headers.get("authorization"), "Bearer service-token");
});

test("delegation refusals fail closed instead of keeping backend authority", async () => {
  for (const exchangeCode of ["not_assigned_to_app", "unit_mismatch", "delegation_not_allowed"]) {
    const denied = fixture({ exchangeStatus: 403, exchangeCode });
    await assert.rejects(denied.core.runAsUser("login-token", () => denied.core.client.getRecord("notes", "one")),
      error => error.status === 403 && error.code === exchangeCode && isCoreError(error));
    assert.equal(denied.calls.filter(call => call.path === "/v2/data/notes/one").length, 0);
  }

  const payload = Buffer.from(JSON.stringify({ junctura_unit: "unit-a" })).toString("base64url");
  const pinned = fixture({ exchangeStatus: 403, exchangeCode: "not_assigned_to_app", serviceToken: `header.${payload}.signature` });
  await assert.rejects(pinned.core.runAsUser("login-token", () => pinned.core.client.getRecord("notes", "one")),
    error => error.status === 403 && error.code === "not_assigned_to_app" && isCoreError(error));
});

test("a login token that expires during a request is refused before token exchange", async () => {
  let now = 100_000;
  const { core, calls } = fixture({ now: () => now });
  const payload = Buffer.from(JSON.stringify({ exp: 101 })).toString("base64url");
  await assert.rejects(core.runAsUser(`header.${payload}.signature`, async () => {
    await core.client.request("/v1/capabilities");
    now = 101_000;
    return core.client.getRecord("notes", "one");
  }), error => isCoreError(error) && error.status === 401 && error.code === "invalid_token");
  assert.equal(calls.some(call => call.path === "/v1/token-exchange" || call.path.startsWith("/v2/data/")), false);
});
