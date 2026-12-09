// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { requestHandler } from "./helpers.mjs";
import { createHash, randomUUID } from "node:crypto";
import { buildManifest } from "@junctura/health-contracts";
import { createPrescriptionHandler } from "../server/prescription-provider.mjs";
import { readFileSync } from "node:fs";
const example = JSON.parse(readFileSync(new URL("../node_modules/@junctura/health-contracts/examples/prescription-verify.json", import.meta.url)));
const appId = "11111111-1111-4111-8111-111111111111",
  pharmacyAppId = "22222222-2222-4222-8222-222222222222",
  subject = "33333333-3333-4333-8333-333333333333",
  invocationId = randomUUID();
const canonical = (v) =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(",")}]`
    : v && typeof v === "object"
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
          .join(",")}}`
      : JSON.stringify(v);
const manifest = buildManifest("prescription-verify", appId),
  capability = {
    capabilityId: manifest.capabilityId,
    version: manifest.version,
    manifestDigest: `sha256:${createHash("sha256").update(canonical(manifest)).digest("hex")}`,
  };
const context = {
  dataSubject: subject,
  purpose: "dispensing",
  emergency: false,
  providerAppId: appId,
  actorAppId: pharmacyAppId,
  invocationId,
  capability,
};
async function fixture(_t, options = {}) {
  const calls = [],
    state = { active: true, context: structuredClone(context), ...options };
  const handler = createPrescriptionHandler({
      appId,
      pharmacyAppId,
      junctura: {
        redeemTicket: async (value) => {
          calls.push(["redeem", value]);
          return { active: state.active, context: state.context };
        },
      },
      prescriptions: {
        verifyFhir: async (...args) => {
          calls.push(["verify", ...args]);
          return example.output;
        },
      },
    });
  return {
    calls,
    state,
    post: (
      body = { invocationId, input: example.input },
      headers = {},
    ) =>
      requestHandler(handler, "/capabilities/prescription-verify",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: "Bearer " + "a".repeat(43),
            ...headers,
          },
          body: typeof body === "string" ? body : JSON.stringify(body),
        },
      ),
  };
}
test("provider only reads after SDK ticket redemption and returns the Health output envelope", async (t) => {
  const f = await fixture(t);
  const response = await f.post();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(f.calls[1], ["verify", subject, example.input]);
  assert.deepEqual(Object.keys(await response.json()), ["output"]);
  assert.deepEqual(f.calls[0][1].input, example.input);
});
test("inactive or replayed tickets cannot read prescriptions", async (t) => {
  const f = await fixture(t, { active: false });
  assert.equal((await f.post()).status, 403);
  assert.equal(
    f.calls.some((v) => v[0] === "verify"),
    false,
  );
});
test("rejects wrong capability/version/digest, caller, subject, purpose and emergency context", async (t) => {
  const f = await fixture(t);
  for (const changed of [
    { providerAppId: pharmacyAppId },
    { actorAppId: appId },
    { purpose: "treatment" },
    { emergency: true },
    { dataSubject: "" },
    { invocationId: randomUUID() },
    { capability: { ...capability, version: "9.0.0" } },
    { capability: { ...capability, capabilityId: "other" } },
    { capability: { ...capability, manifestDigest: "sha256:wrong" } },
  ]) {
    f.state.context = { ...context, ...changed };
    assert.equal((await f.post()).status, 403);
  }
  assert.equal(
    f.calls.some((v) => v[0] === "verify"),
    false,
  );
});
test("malformed or oversized payloads fail before spending a ticket", async (t) => {
  const f = await fixture(t);
  for (const body of [
    "{",
    null,
    [],
    { invocationId, input: { ...example.input, diagnosis: "injected" } },
  ])
    assert.equal((await f.post(body)).status, 400);
  assert.equal((await f.post("x".repeat(4097))).status, 413);
  assert.equal(f.calls.length, 0);
});
