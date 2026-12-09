// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import test from "node:test";
import { buildManifest } from "@junctura/health-contracts";
import { createReferralLookup, validateLookup } from "../server/referrals.mjs";
const providerAppId = "11111111-1111-4111-8111-111111111111";
const subject = "22222222-2222-4222-8222-222222222222";
const executionId = "33333333-3333-4333-8333-333333333333";
const example = JSON.parse(readFileSync(new URL("../node_modules/@junctura/health-contracts/examples/referral-summary.json", import.meta.url)));
const input = { patientSubject: subject, ...example.input };
const output = example.output;
output.entry.find(entry => entry.resource.resourceType === "ServiceRequest").resource.performer = [{ reference: "Organization/benh-vien-b" }];
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}` : JSON.stringify(value);
const manifest = buildManifest("referral-summary", providerAppId);
const item = { capabilityId: manifest.capabilityId, providerAppId, version: manifest.version, digest: `sha256:${createHash("sha256").update(canonical(manifest)).digest("hex")}`, state: "published" };
function fixture(overrides = {}) {
  const calls = [];
  const junctura = { discover: async (...args) => { calls.push(["discover", ...args]); return { items: [item] }; },
    execute: async (...args) => { calls.push(["execute", ...args]); return { executionId }; },
    waitForExecution: async (...args) => { calls.push(["wait", ...args]); return { state: "succeeded", output }; }, ...overrides };
  return { calls, lookup: createReferralLookup({ junctura, providerAppId }) };
}
test("uses exact Health manifest, input, subject context and the Core SDK", async () => {
  const { lookup, calls } = fixture();
  const result = await lookup(input);
  assert.deepEqual(result.bundle, output);
  assert.equal(result.referral.toFacility, "benh-vien-b");
  const [, target, payload, key, context] = calls.find(call => call[0] === "execute");
  assert.deepEqual(target, { kind: "capability", capability: { capabilityId: item.capabilityId, version: item.version, manifestDigest: item.digest } });
  assert.deepEqual(payload, { referralId: input.referralId });
  assert.equal(key, undefined);
  assert.deepEqual(context, { purpose: "referral_intake", dataSubject: subject });
  assert.equal(result.patientSubject, subject);
});
test("rejects extra context/emergency flags, malformed subjects and invalid input before Core", () => {
  for (const value of [null, [], {}, { ...input, emergency: true }, { ...input, purpose: "treatment" },
    { ...input, patientSubject: "P0001" }, { ...input, referralId: "x".repeat(65) }, { ...input, referralId: "\n" }, { ...input, referralId: "a\nb" }]) {
    assert.throws(() => validateLookup(value), { code: "invalid_lookup" });
  }
});
test("discovers across pages but refuses a different contract digest or provider", async () => {
  const { lookup, calls } = fixture({ discover: async ({ cursor }) => !cursor ? { items: [], nextCursor: "next" } : { items: [item] } });
  assert.equal((await lookup(input)).executionId, executionId);
  assert.equal(calls.filter(call => call[0] === "execute").length, 1);
  for (const changed of [{ digest: "sha256:bad" }, { providerAppId: subject }, { version: "1.2.0" }, { state: "revoked" }]) {
    const f = fixture({ discover: async () => ({ items: [{ ...item, ...changed }] }) });
    await assert.rejects(f.lookup(input), { code: "referral_capability_unavailable" });
    assert.equal(f.calls.some(call => call[0] === "execute"), false);
  }
});
test("bounds discovery and cancellation without submitting a new execution", async () => {
  const f = fixture({ discover: async () => ({ items: [], nextCursor: "loop" }) });
  await assert.rejects(f.lookup(input), { code: "invalid_core_response" });
  const cancel = new AbortController(); cancel.abort();
  const stopped = fixture();
  await assert.rejects(stopped.lookup(input, cancel.signal), { code: "referral_timeout" });
  assert.equal(stopped.calls.length, 0);
});
test("keeps consent, access denial, timeout and provider failures distinct", async () => {
  for (const [error, code] of [
    [{ code: "subject_consent_required", status: 403 }, "subject_consent_required"],
    [{ status: 403 }, "referral_access_denied"], [{ status: 401 }, "core_unavailable"],
    [{ name: "TimeoutError" }, "referral_timeout"],
  ]) await assert.rejects(fixture({ execute: async () => { throw error; } }).lookup(input), { code });
  for (const [result, code] of [
    [{ state: "failed", error: "provider_failed" }, "referral_provider_failed"],
    [{ state: "failed", error: "subject_consent_required" }, "subject_consent_required"],
    [{ state: "timed_out" }, "referral_timeout"], [{ state: "outcome_unknown" }, "referral_provider_failed"],
  ]) await assert.rejects(fixture({ waitForExecution: async () => result }).lookup(input), { code });
});
test("refuses invalid output, wrong referral, unknown urgency and invalid dates", async () => {
  for (const [index, changed] of [[0, { diagnosis: "private" }], [0, { id: "OTHER" }], [0, { priority: "nonsense" }], [2, { period: { start: "x".repeat(24) } }]]) {
    const invalid = structuredClone(output);
    Object.assign(invalid.entry[index].resource, changed);
    await assert.rejects(fixture({ waitForExecution: async () => ({ state: "succeeded", output: invalid }) }).lookup(input), { code: "invalid_referral_output" });
  }
});
test("missing Core configuration fails explicitly", async () => {
  await assert.rejects(createReferralLookup({ junctura: null })(input), { code: "referrals_not_configured" });
});
test("asks once more when the first answer misses Core's deadline, and only once", async () => {
  const states = [{ state: "outcome_unknown", error: "execution_deadline_expired" }, { state: "succeeded", output }];
  const { lookup, calls } = fixture({ waitForExecution: async () => states.shift() });
  assert.deepEqual((await lookup(input)).bundle, output);
  assert.equal(calls.filter(call => call[0] === "execute").length, 2);
  const again = fixture({ waitForExecution: async () => ({ state: "outcome_unknown" }) });
  await assert.rejects(again.lookup(input), { code: "referral_provider_failed" });
  assert.equal(again.calls.filter(call => call[0] === "execute").length, 2);
  const failed = fixture({ waitForExecution: async () => ({ state: "failed", error: "provider_failed" }) });
  await assert.rejects(failed.lookup(input), { code: "referral_provider_failed" });
  assert.equal(failed.calls.filter(call => call[0] === "execute").length, 1);
});

test("dựng lịch sử của Bình từ basedOn và lấy dị ứng riêng từ Clinic", async () => {
  const peer = "44444444-4444-4444-8444-444444444444";
  const transfer = JSON.parse(readFileSync(new URL("../node_modules/@junctura/health-contracts/examples/transfer-summary.json", import.meta.url)));
  const priorId = "CT-BINH-CHUYEN-TUYEN";
  const root = structuredClone(output);
  for (const {resource} of root.entry) {
    if (resource.resourceType === "Patient") resource.id = "P0002";
    else resource.subject = { reference: "Patient/P0002" };
    if (resource.resourceType === "ServiceRequest") {
      resource.id = priorId;
      resource.performer = [{ reference: "Organization/benh-vien-a" }];
    }
  }
  const peerManifest = buildManifest("transfer-summary", peer);
  const peerItem = { ...item, providerAppId: peer, capabilityId: peerManifest.capabilityId,
    digest: `sha256:${createHash("sha256").update(canonical(peerManifest)).digest("hex")}` };
  const calls = [];
  const clinic = { entry: [{ resource: { resourceType: "Patient", id: "P0002" } }] };
  const lookup = createReferralLookup({ providerAppId, transferProviderAppId: peer,
    transferContext: async () => ({ rootId: priorId }),
    lookupAllergies: async patientSubject => { assert.equal(patientSubject, subject); return { bundle: clinic }; },
    junctura: {
      discover: async () => ({ items: [item, peerItem] }),
      execute: async (target, payload, key, context) => {
        calls.push({ target, payload, context });
        return { executionId };
      },
      waitForExecution: async () => ({ state: "succeeded", output: calls.length === 1 ? transfer.output : root }),
    },
  });
  const result = await lookup({ patientSubject: subject, referralId: transfer.input.transferId });
  assert.equal(result.allergies, clinic);
  assert.deepEqual(result.transferHistory.map(({ id, to }) => [id, to]), [
    [priorId, "benh-vien-a"], [transfer.input.transferId, "benh-vien-b"],
  ]);
  assert.deepEqual(calls.map(({ payload, context }) => ({ payload, context })), [
    { payload: transfer.input, context: { purpose: "transfer_intake", dataSubject: subject } },
    { payload: { referralId: priorId }, context: { purpose: "referral_intake", dataSubject: subject } },
  ]);
});

test("chuỗi basedOn không về đúng phiếu gốc của ca đang chờ thì không nhận", async () => {
  const peer = "44444444-4444-4444-8444-444444444444";
  const transfer = JSON.parse(readFileSync(new URL("../node_modules/@junctura/health-contracts/examples/transfer-summary.json", import.meta.url)));
  const [patient] = transfer.output.entry.map(({ resource }) => resource).filter(({ resourceType }) => resourceType === "Patient");
  const other = { resourceType: "Bundle", type: "collection", entry: [
    { resource: patient },
    { resource: { resourceType: "ServiceRequest", id: "CT-BINH-CHUYEN-TUYEN", status: "completed", intent: "order",
      subject: { reference: `Patient/${patient.id}` }, performer: [{ reference: "Organization/benh-vien-a" }] } },
  ] };
  const peerManifest = buildManifest("transfer-summary", peer);
  const peerItem = { ...item, providerAppId: peer, capabilityId: peerManifest.capabilityId,
    digest: `sha256:${createHash("sha256").update(canonical(peerManifest)).digest("hex")}` };
  const lookup = createReferralLookup({ providerAppId, transferProviderAppId: peer,
    // The case waiting here came from another clinic referral than the one this transfer is based on.
    transferContext: async () => ({ rootId: "CT-KHAC" }),
    localTransfer: async () => other,
    lookupAllergies: async () => ({ bundle: { entry: [{ resource: { resourceType: "Patient", id: patient.id } }] } }),
    junctura: {
      discover: async () => ({ items: [item, peerItem] }),
      execute: async () => ({ executionId }),
      waitForExecution: async () => ({ state: "succeeded", output: transfer.output }),
    },
  });
  await assert.rejects(lookup({ patientSubject: subject, referralId: transfer.input.transferId }),
    { status: 404, code: "referral_not_found" });
});
