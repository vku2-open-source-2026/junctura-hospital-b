// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { randomBytes, createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadConfig } from "../server/config.mjs";
import { parseEnv } from "../server/env.mjs";
import { WORKFLOW_KEY } from "../server/admissions.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

export function totp(secret, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const digest = createHmac("sha1", secret).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, "0");
}

function otpCredential(secret) {
  return { type: "otp", userLabel: "Hospital workflow setup",
    secretData: JSON.stringify({ value: secret }),
    credentialData: JSON.stringify({ subType: "totp", digits: 6, period: 30, algorithm: "HmacSHA1", counter: 0 }) };
}

export function stableKey(text) {
  const bytes = createHash("sha256").update(text).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function consoleAdminToken(tenant) {
  if (process.env.JUNCTURA_CONSOLE_ADMIN_TOKEN) return process.env.JUNCTURA_CONSOLE_ADMIN_TOKEN;
  const coreDir = resolve(root, process.env.JUNCTURA_DXOS_DIR ?? "../junctura-dxos");
  if (!process.env.KEYCLOAK_ADMIN_PASSWORD) process.loadEnvFile(resolve(coreDir, ".env"));
  const { connectDemoStack } = await import(pathToFileURL(resolve(coreDir, "scripts/lib/demo-stack.mjs")).href);
  const stack = await connectDemoStack({ tenant });
  const username = `hospital-b-workflow-${tenant}`;
  const password = randomBytes(24).toString("hex");
  const secret = randomBytes(20).toString("base64url");
  const existing = (await (await stack.admin(`users?username=${encodeURIComponent(username)}&exact=true`)).json())[0];
  const profile = { username, enabled: true, emailVerified: true, email: `${username}@example.invalid`,
    firstName: "Hospital", lastName: "Workflow", attributes: { tenant_id: [tenant] },
    credentials: [{ type: "password", value: password, temporary: false }] };
  let id = existing?.id;
  if (!id) {
    const created = await stack.admin("users", profile);
    if (created.status !== 201) throw new Error(`Could not create the local console administrator (${created.status}).`);
    id = created.headers.get("location").split("/").at(-1);
  } else {
    await stack.must(await stack.admin(`users/${id}/reset-password`, { type: "password", value: password, temporary: false }, "PUT"),
      [204], "Reset workflow operator password");
  }
  await stack.must(await stack.admin(`users/${id}/groups/${stack.group.id}`, undefined, "PUT"), [204], "Add workflow operator to the tenant");
  await stack.must(await stack.admin(`users/${id}/role-mappings/realm`, stack.roles), [204], "Grant workflow operator realm roles");
  const consoleClient = (await (await stack.admin("clients?clientId=junctura-console")).json())[0];
  if (!consoleClient) throw new Error("The local console client is missing.");
  const role = await (await stack.admin(`clients/${consoleClient.id}/roles/console-admin`)).json();
  if (!role?.id) throw new Error("The local console-admin role is missing.");
  await stack.must(await stack.admin(`users/${id}/role-mappings/clients/${consoleClient.id}`, [role]), [204], "Grant workflow operator console-admin");
  const credentials = await stack.admin(`users/${id}/credentials`);
  if (credentials.status === 200) {
    for (const credential of await credentials.json()) {
      if (credential.type !== "otp") continue;
      await stack.must(await stack.admin(`users/${id}/credentials/${encodeURIComponent(credential.id)}`, undefined, "DELETE"),
        [204], "Remove the previous workflow operator OTP");
    }
  }
  await stack.must(await stack.admin(`users/${id}/credentials`, otpCredential(secret)), [201, 204], "Configure workflow operator OTP");
  const response = await fetch(`${stack.issuer}/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "password", client_id: "junctura-console", username, password, otp: totp(secret) }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("Could not sign in the local console administrator.");
  return (await response.json()).access_token;
}

export async function main() {
  try {
    const config = loadConfig({ cwd: root });
    if (!config.junctura) throw new Error("Prepare the Health demo application first.");
    const url = new URL(config.junctura.baseUrl);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("This operator helper is for local/demo Core only.");
    const hospitalEnv = parseEnv(readFileSync(resolve(config.healthDir, ".junctura/demo/junctura-hospital-b.env"), "utf8"));
    const tenant = process.env.JUNCTURA_TENANT ?? hospitalEnv.JUNCTURA_TENANT;
    if (!tenant) throw new Error("JUNCTURA_TENANT is missing.");
    const xml = readFileSync(resolve(root, "workflows/hospital-b-intake-v1.bpmn20.xml"), "utf8");
    const token = await consoleAdminToken(tenant);
    const key = stableKey(xml);
    const response = await fetch(`${config.junctura.baseUrl}/v1/workflows/definitions`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify({ xml }),
    });
    let body;
    try { body = await response.json(); } catch { body = null; }
    if (![200, 201].includes(response.status)) {
      const error = typeof body?.error === "string" ? body.error : "publish_failed";
      console.error(`Workflow publish failed (${response.status}, ${error}).`);
      if (error === "definition_invalid" && Array.isArray(body?.problems)) {
        for (const problem of body.problems) console.error(`${problem.rule}: ${problem.detail}`);
      }
      process.exitCode = 1;
    } else if (body?.key !== WORKFLOW_KEY || typeof body.id !== "string" || !Number.isInteger(body.version)) {
      console.error("Workflow publish returned an unexpected definition.");
      process.exitCode = 1;
    } else {
      console.log(`Hospital admission workflow ${body.key} version ${body.version} is deployed for ${tenant}.`);
      console.log(`Definition ID: ${body.id}`);
      console.log("Operator step: attach a policy binding this definition version to the Hospital unit, allowed units and a candidate group for the waiting user task before starting executions.");
    }
  } catch (error) {
    console.error(error.status ? "Could not authenticate with the local Core." : error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();
