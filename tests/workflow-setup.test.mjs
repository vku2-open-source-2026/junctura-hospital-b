// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { stableKey, totp } from "../scripts/setup-admission-workflow.mjs";

test("local workflow operator TOTP matches the RFC 6238 SHA-1 vectors", () => {
  const secret = "12345678901234567890";
  assert.equal(totp(secret, 59_000), "287082");
  assert.equal(totp(secret, 1_111_111_109_000), "081804");
});

test("workflow idempotency key is a stable UUID derived from the XML", () => {
  const key = stableKey("<definitions/>");
  assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(stableKey("<definitions/>"), key);
  assert.notEqual(stableKey("<definitions/> "), key);
});
