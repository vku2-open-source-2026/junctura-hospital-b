// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../server/app.mjs";
import { createVerifier } from "../server/jwt.mjs";
import { buildStaff } from "../server/staff.mjs";
import { CLIENT, ISSUER, makeSigner, requestHandler } from "./helpers.mjs";

const accounts = { users: [
  { subject: "doctor-subject", username: "bacsi.benhvienb", displayName: "Bác sĩ thử nghiệm", role: "physician", app: "junctura-hospital-b" },
  { subject: "clinic-subject", username: "ysi.tramyte", displayName: "Y sĩ", role: "clinic-staff", app: "junctura-clinic" },
  { subject: "insurance-subject", username: "giamdinh.baohiem", displayName: "Giám định viên", role: "claims-assessor", app: "junctura-insurance" },
  { subject: "unknown-subject", username: "unknown", role: "unknown", app: "junctura-hospital-b" },
] };
async function fixture(t, options = {}) {
  const signer = makeSigner();
  const dir = mkdtempSync(join(tmpdir(), "hospital-test-"));
  writeFileSync(join(dir, "index.html"), "<html lang='vi'>Hospital shell</html>");
  const config = { issuer: ISSUER, webClientId: CLIENT, facility: "Bệnh viện thử nghiệm", staticDir: dir, clientSecret: "never-public", demoEnabled: options.demoEnabled };
  const verifier = options.verifier ?? createVerifier({ issuer: ISSUER, clientId: CLIENT, getJson: async () => ({ keys: [signer.jwk] }) });
  const handler = createApp({ config, staff: buildStaff(accounts), verifier, lookupReferral: options.lookupReferral, admissions: options.admissions, examinations: options.examinations, prescriptions: options.prescriptions, costs: options.costs, emergency: options.emergency, emergencyExample: options.emergencyExample, examples: options.examples, runAsUser: options.runAsUser, intake: options.intake });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { signer, request: (path, claims, init = {}) => requestHandler(handler, path, {
    ...init, headers: { ...(claims === null ? {} : { Authorization: `Bearer ${signer.sign(claims)}` }), ...init.headers },
  }) };
}
test("public configuration contains only browser-safe fields", async t => {
  const { request } = await fixture(t);
  const response = await request("/api/config", null);
  assert.deepEqual(await response.json(), { issuer: ISSUER, clientId: CLIENT, facility: "Bệnh viện thử nghiệm", product: "Bệnh viện B", provenance: null });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal((await request("/health", null)).status, 200);
});
test("publishes the configured provenance destination", async t => {
  const provenance = { consoleUrl: "https://console.example.test", ownerAppId: "aa1aa111-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
  const handler = createApp({ config: { issuer: ISSUER, webClientId: CLIENT, provenance } });
  const writeHead = t.mock.fn();
  const end = t.mock.fn();
  await handler({ url: "/api/config", method: "GET" }, { writeHead, end });
  assert.equal(writeHead.mock.calls[0].arguments[0], 200);
  assert.deepEqual(JSON.parse(end.mock.calls[0].arguments[0]).provenance, provenance);
});
test("requires verified Hospital identity, not browser-supplied roles", async t => {
  const { request } = await fixture(t);
  assert.equal((await request("/api/me", null)).status, 401);
  for (const claims of [
    { exp: 1 }, { iss: "https://evil.test" }, { azp: "health-clinic-web" },
  ]) assert.equal((await request("/api/me", claims)).status, 401);
  for (const claims of [
    { sub: "clinic-subject", preferred_username: "ysi.tramyte", role: "physician" },
    { sub: "insurance-subject", preferred_username: "giamdinh.baohiem" },
    { sub: "unknown-subject", preferred_username: "unknown" },
    { sub: "someone-else", preferred_username: "bacsi.benhvienb" },
    { sub: "doctor-subject", preferred_username: "ysi.tramyte" },
  ]) assert.equal((await request("/api/me", claims)).status, 403);
  const response = await request("/api/me", {});
  assert.equal(response.status, 200);
  const me = await response.json();
  assert.equal(me.role, "physician");
  assert.deepEqual(me.permissions, ["workspace.read"]);
});
test("identity infrastructure errors fail closed without internal details", async t => {
  const { request } = await fixture(t, { verifier: async () => { throw new Error("private-host secret"); } });
  const response = await request("/api/me", {});
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "identity_unavailable" });
});
test("serves the SPA without exposing source, unknown assets or invented APIs", async t => {
  const { request } = await fixture(t);
  assert.match(await (await request("/", null)).text(), /Hospital shell/);
  assert.equal((await request("/login", null)).status, 200);
  assert.equal((await request("/missing.js", null)).status, 404);
  assert.equal((await request("/%2e%2e%5c.env", null)).status, 404);
  assert.equal((await request("/api/patients", {})).status, 404);
  assert.equal((await request("/api/me", {}, { method: "POST" })).status, 405);
});
test("maps seeded staff subjects to actual Keycloak subjects", () => {
  const staff = buildStaff(accounts, { "doctor-subject": "actual-subject" });
  assert.equal(staff.has("doctor-subject"), false);
  assert.equal(staff.get("actual-subject").username, "bacsi.benhvienb");
  assert.equal(staff.size, 1);
});

test("lookup API authenticates before Core and requires bounded JSON POST", async t => {
  let calls = 0;
  const { request } = await fixture(t, { lookupReferral: async body => { calls++; return { requested: body.referralId }; } });
  const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ patientSubject: "subject", referralId: "CT-TEST" }) };
  assert.equal((await request("/api/referrals/lookup", null, init)).status, 401);
  assert.equal((await request("/api/referrals/lookup", { sub: "insurance-subject", preferred_username: "giamdinh.baohiem" }, init)).status, 403);
  assert.equal(calls, 0);
  assert.equal((await request("/api/referrals/lookup", {})).status, 405);
  assert.equal((await request("/api/referrals/lookup?patient=private", {}, init)).status, 400);
  assert.equal((await request("/api/referrals/lookup", {}, { ...init, body: "{" })).status, 400);
  assert.equal((await request("/api/referrals/lookup", {}, { ...init, headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await request("/api/referrals/lookup", {}, { ...init, body: "x".repeat(4097) })).status, 413);
  const response = await request("/api/referrals/lookup", {}, init);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { requested: "CT-TEST" });
  assert.equal(calls, 1);
});


test("admission routes require Hospital physician and use the verified actor", async t => {
  let actor; let writes = 0;
  const { request } = await fixture(t, { admissions: {
    list: async () => ({ items: [], atCapacity: false }),
    admit: async (body, user) => { writes++; actor = user; return { created: true, admission: { id: "saved" } }; },
    call: async id => { writes++; return { admission: { id, status: "called" } }; },
  } });
  const init = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" };
  assert.equal((await request("/api/admissions", null, init)).status, 401);
  assert.equal((await request("/api/admissions", { sub: "insurance-subject", preferred_username: "giamdinh.baohiem" }, init)).status, 403);
  assert.equal(writes, 0);
  assert.equal((await request("/api/admissions", {}, init)).status, 201);
  assert.equal(actor.subject, "doctor-subject");
  assert.equal((await request("/api/admissions", {})).status, 200);
  assert.equal((await request("/api/admissions?patient=private", {})).status, 400);
  const path = "/api/admissions/22222222-2222-4222-8222-222222222222/call";
  assert.equal((await request(path, {}, { ...init, body: '{"workflowId":"injected"}' })).status, 400);
  assert.equal((await request(path, {}, init)).status, 200);
  assert.equal(writes, 2);
});

test("authenticated user requests run inside the delegated Core context", async t => {
  let seen;
  const { request } = await fixture(t, { runAsUser: (token, work) => { seen = token; return work(); } });
  assert.equal((await request("/api/me", {})).status, 200);
  assert.ok(seen, "the verified login token is forwarded to the Core context");
});

test("Core 0.3 refusals are returned with their error code", async t => {
  const { request } = await fixture(t, { admissions: { list: async () => { throw Object.assign(new Error("denied"), { status: 403, code: "unit_mismatch" }); } } });
  const response = await request("/api/admissions", {});
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "unit_mismatch" });
});

test("synthetic demo examples are opt-in and authenticated", async t => {
  const disabled = await fixture(t, { examples: [{ referralId: "DEMO" }] });
  assert.equal((await disabled.request("/api/demo/referrals", {})).status, 404);
  const enabled = await fixture(t, { demoEnabled: true, examples: [{ referralId: "DEMO" }] });
  assert.equal((await enabled.request("/api/demo/referrals", null)).status, 401);
  assert.deepEqual(await (await enabled.request("/api/demo/referrals", {})).json(), { items: [{ referralId: "DEMO" }] });
});


test("examination routes authenticate first and pass only verified physician identity", async t => {
  const calls=[];
  const { request }=await fixture(t,{examinations:{open:async body=>{calls.push(["open",body]);return {notes:[]};},summary:async body=>{calls.push(["summary",body]);return {};},save:async(body,actor)=>{calls.push(["save",body,actor]);return {created:true};}}});
  const init={method:"POST",headers:{"content-type":"application/json"},body:"{}"};
  for(const action of ["open","summary","notes"]){const path=`/api/examinations/${action}`;
    assert.equal((await request(path,null,init)).status,401);
    assert.equal((await request(path,{sub:"insurance-subject",preferred_username:"giamdinh.baohiem"},init)).status,403);
    assert.equal((await request(path,{})).status,405);
    assert.equal((await request(path+"?patient=private",{},init)).status,400);
    assert.equal((await request(path,{}, {...init,body:"x".repeat(16385)})).status,413);
  }
  assert.equal(calls.length,0);
  assert.equal((await request("/api/examinations/open",{},init)).status,200);
  assert.equal((await request("/api/examinations/summary",{},init)).status,200);
  assert.equal((await request("/api/examinations/notes",{},init)).status,201);
  assert.equal(calls[2][2].subject,"doctor-subject");
});


test("prescription API authenticates physician and attaches the verified prescriber",async t=>{const calls=[];const {request}=await fixture(t,{prescriptions:{list:async()=>({items:[]}),open:async()=>({}),check:async()=>({}),issue:async(body,actor)=>{calls.push(actor);return {created:true};}}});const init={method:"POST",headers:{"content-type":"application/json"},body:"{}"};for(const action of ["open","check","issue"]){const path=`/api/prescriptions/${action}`;assert.equal((await request(path,null,init)).status,401);assert.equal((await request(path,{sub:"insurance-subject",preferred_username:"giamdinh.baohiem"},init)).status,403);assert.equal((await request(path,{})).status,405);assert.equal((await request(path+"?patient=private",{},init)).status,400);}assert.equal(calls.length,0);assert.equal((await request("/api/prescriptions/issue",{}, {...init,body:"x".repeat(32769)})).status,413);assert.equal((await request("/api/prescriptions/issue",{},init)).status,201);assert.equal(calls[0].subject,"doctor-subject");assert.equal((await request("/api/prescriptions",{})).status,200);});

test("emergency routes require a verified physician and cannot route a review decision",async t=>{const calls=[];const {request}=await fixture(t,{emergency:{access:async(body,actor)=>{calls.push(actor);return {};},end:async()=>({ended:true}),history:async()=>({items:[]})}});const init={method:"POST",headers:{"content-type":"application/json"},body:"{}"};assert.equal((await request("/api/emergency/access",null,init)).status,401);assert.equal((await request("/api/emergency/access",{sub:"insurance-subject",preferred_username:"giamdinh.baohiem"},init)).status,403);assert.equal(calls.length,0);assert.equal((await request("/api/emergency/access",{},init)).status,200);assert.equal(calls[0].subject,"doctor-subject");assert.equal((await request("/api/emergency/history",{})).status,200);assert.equal((await request("/api/emergency/history?subject=private",{})).status,400);assert.equal((await request("/api/emergency/review",{},init)).status,404);assert.equal((await request("/api/emergency/access",{}, {...init,body:"x".repeat(4097)})).status,413);});

test("cost API authenticates physician and attaches only verified identity",async t=>{
 const calls=[];const {request}=await fixture(t,{costs:{list:async()=>({items:[]}),open:async body=>({body}),create:async(body,actor)=>{calls.push({body,actor});return {created:true,cost:{id:"cost"}};}}});
 const init={method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({admissionId:"demo"})};
 assert.equal((await request("/api/costs/create",null,init)).status,401);
 assert.equal((await request("/api/costs/create",{sub:"insurance-subject",preferred_username:"giamdinh.baohiem"},init)).status,403);
 assert.equal(calls.length,0);assert.equal((await request("/api/costs/create",{},init)).status,201);
 assert.equal(calls[0].actor.subject,"doctor-subject");assert.equal((await request("/api/costs?patient=demo",{})).status,400);
 assert.equal((await request("/api/costs/create",{},{...init,body:"x".repeat(16385)})).status,413);
});
