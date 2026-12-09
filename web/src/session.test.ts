// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { lookupReferral } from "./api";
import { clearSession, completeLogin, freshAccessToken, loadSession, saveSession } from "./auth";
const settings = { issuer: "https://id.example.test", clientId: "health-hospital-b-web" };
afterEach(() => { clearSession(); vi.unstubAllGlobals(); });
it("rejects a mismatched callback state before contacting Junctura", async () => {
  sessionStorage.setItem("hospital.pending", JSON.stringify({ state: "expected", verifier: "private" }));
  const request = vi.fn(); vi.stubGlobal("fetch", request);
  await expect(completeLogin(settings, "?code=code&state=forged")).rejects.toThrow("state");
  expect(request).not.toHaveBeenCalled();
  expect(loadSession()).toBeNull();
});
it("does not return expired tokens without a refresh token", async () => {
  saveSession({ accessToken: "old", expiresAt: 0 });
  expect(await freshAccessToken(settings)).toBeNull();
});
it("removes the local session when Junctura refuses refresh", async () => {
  saveSession({ accessToken: "old", refreshToken: "refresh", expiresAt: 0 });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
  expect(await freshAccessToken(settings)).toBeNull();
  expect(loadSession()).toBeNull();
});

it.each([20_000, -7 * 60_000])("refreshes before referral lookup with %i ms left on the login token", async remaining => {
  saveSession({ accessToken: "original", refreshToken: "refresh", expiresAt: Date.now() + remaining });
  const result = { referralId: "CT-TEST" };
  const request = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "renewed", refresh_token: "rotated", expires_in: 300 }) })
    .mockResolvedValueOnce({ ok: true, json: async () => result });
  vi.stubGlobal("fetch", request);
  const input = { patientSubject: "subject", referralId: "CT-TEST" };
  await expect(lookupReferral(settings, input, new AbortController().signal)).resolves.toEqual(result);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenNthCalledWith(1, `${settings.issuer}/protocol/openid-connect/token`, expect.objectContaining({ method: "POST" }));
  expect(Object.fromEntries(request.mock.calls[0][1].body)).toEqual({
    client_id: settings.clientId, grant_type: "refresh_token", refresh_token: "refresh",
  });
  expect(request).toHaveBeenNthCalledWith(2, "/api/referrals/lookup", expect.objectContaining({
    headers: expect.objectContaining({ Authorization: "Bearer renewed" }),
  }));
  expect(loadSession()?.refreshToken).toBe("rotated");
});

it("shares a single refresh across concurrent API calls", async () => {
  saveSession({ accessToken: "old", refreshToken: "refresh", expiresAt: 0 });
  const request = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ access_token: "renewed", expires_in: 300 }) });
  vi.stubGlobal("fetch", request);
  await expect(Promise.all([freshAccessToken(settings), freshAccessToken(settings)])).resolves.toEqual(["renewed", "renewed"]);
  expect(request).toHaveBeenCalledOnce();
});

it("discards a refresh response after sign-out", async () => {
  saveSession({ accessToken: "old", refreshToken: "refresh", expiresAt: 0 });
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
  const pending = freshAccessToken(settings);
  clearSession();
  finish(Response.json({ access_token: "renewed", expires_in: 300 }));
  await expect(pending).resolves.toBeNull();
  expect(loadSession()).toBeNull();
});

it("keeps a token that is more than 30 seconds from expiring", async () => {
  const now = 1_000_000;
  saveSession({ accessToken: "fresh-enough", expiresAt: now + 60_000 });
  const request = vi.fn(); vi.stubGlobal("fetch", request);
  expect(await freshAccessToken(settings, now)).toBe("fresh-enough");
  expect(request).not.toHaveBeenCalled();
});
