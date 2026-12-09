// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadConfig } from "../server/config.mjs";
import { loadStaff } from "../server/staff.mjs";

test("loads the Hospital Health env and honors explicit environment values", t => {
  const dir = mkdtempSync(join(tmpdir(), "hospital-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, ".junctura/demo"), { recursive: true });
  writeFileSync(join(dir, ".junctura/demo/junctura-hospital-b.env"), 'JUNCTURA_ISSUER="http://127.0.0.1:8080/identity/realms/junctura"\nJUNCTURA_WEB_CLIENT_ID=health-hospital-b-web\nWEB_PORT=5186\n');
  const config = loadConfig({ env: { JUNCTURA_HEALTH_DIR: dir, HOSPITAL_B_PORT: "5196" }, cwd: dir });
  assert.equal(config.port, 5196);
  assert.equal(config.webClientId, "health-hospital-b-web");
  assert.ok(!("clientSecret" in config));
});
test("requires both public provenance settings to enable the link", () => {
  const env = { JUNCTURA_ISSUER: "https://id.example.test", JUNCTURA_WEB_CLIENT_ID: "health-hospital-b-web" };
  const consoleUrl = "https://console.example.test";
  const ownerAppId = "aa1aa111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const load = extra => loadConfig({ env: { ...env, ...extra }, cwd: tmpdir() });
  assert.equal(load({}).provenance, null);
  assert.equal(load({ JUNCTURA_CONSOLE_URL: consoleUrl }).provenance, null);
  assert.equal(load({ JUNCTURA_APP_ID: ownerAppId }).provenance, null);
  const config = load({ JUNCTURA_CONSOLE_URL: consoleUrl, JUNCTURA_APP_ID: ownerAppId });
  assert.deepEqual(config.provenance, { consoleUrl, ownerAppId });
  assert.equal(config.appId, ownerAppId);
});
test("rejects missing identity settings, insecure remote issuer and invalid port", () => {
  assert.throws(() => loadConfig({ env: {}, cwd: tmpdir() }), /demo:setup/);
  const env = { JUNCTURA_ISSUER: "http://evil.test/realm", JUNCTURA_WEB_CLIENT_ID: "health-hospital-b-web" };
  assert.throws(() => loadConfig({ env }), /HTTPS/);
  assert.throws(() => loadConfig({ env: { ...env, JUNCTURA_ISSUER: "https://id.example.test", HOSPITAL_B_PORT: "NaN" } }), /PORT/);
});
test("loads only physicians from the shared synthetic account directory", t => {
  const dir = mkdtempSync(join(tmpdir(), "hospital-staff-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const accountsFile = join(dir, "accounts.json");
  writeFileSync(accountsFile, JSON.stringify({ users: [
    { app: "junctura-hospital-b", role: "physician", username: "bacsi.benhvienb", subject: "physician-b" },
    { app: "junctura-hospital-b", role: "receptionist", username: "tieptan.benhvienb", subject: "reception-b" },
    { app: "junctura-hospital", role: "physician", username: "bacsi.benhvien", subject: "physician-a" },
  ] }));
  const staff = loadStaff({ accountsFile, subjectsFile: join(dir, "subjects.json") });
  assert.equal(staff.size, 1);
  assert.ok([...staff.values()].every(user => user.role === "physician"));
  assert.ok([...staff.values()].some(user => user.username === "bacsi.benhvienb"));
});
