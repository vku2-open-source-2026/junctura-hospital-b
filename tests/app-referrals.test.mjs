// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../server/app.mjs";
import { createVerifier } from "../server/jwt.mjs";
import { CLIENT, ISSUER, makeSigner } from "./helpers.mjs";

test("referral lookup rejects expired tokens inside and beyond verifier clock tolerance", async () => {
  const now = Math.floor(Date.now() / 1000);
  const { jwk, sign } = makeSigner();
  const verifier = createVerifier({ issuer: ISSUER, clientId: CLIENT, getJson: async () => ({ keys: [jwk] }), now: () => now * 1000 });
  const app = createApp({
    config: { issuer: ISSUER }, verifier, staff: new Map(),
    runAsUser() { assert.fail("expired token reached user delegation"); },
    lookupReferral() { assert.fail("expired token reached the referral lookup"); },
  });
  for (const secondsPastExpiry of [0, 10, 60]) {
    const request = {
      url: "/api/referrals/lookup", method: "POST",
      headers: { authorization: `Bearer ${sign({ exp: now - secondsPastExpiry })}` },
    };
    let status, body;
    await app(request, {
      writeHead(code) { status = code; },
      end(json) { body = JSON.parse(json); },
    });
    assert.equal(status, 401);
    assert.deepEqual(body, { error: "invalid_token" });
  }
});
