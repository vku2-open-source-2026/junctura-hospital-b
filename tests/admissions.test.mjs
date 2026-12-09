// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import test from "node:test";
import { createAdmissions, admissionKey, validateAdmission, COLLECTION, EXAM_NOTES, WORKFLOW_KEY } from "../server/admissions.mjs";
import { createExaminations } from "../server/examinations.mjs";
import { createPrescriptions } from "../server/prescriptions.mjs";
import { createCosts } from "../server/costs.mjs";
import { createApp } from "../server/app.mjs";
import { buildStaff } from "../server/staff.mjs";
import { ReferralError } from "../server/referrals.mjs";
const appId = "11111111-1111-4111-8111-111111111111";
const subject = "22222222-2222-4222-8222-222222222222";
const body = { patientSubject: subject, referralId: "CT-TEST", patientName: "Người bệnh giả lập", birthYear: 1990, sex: "unknown", identityConfirmed: true };
const actor = { subject: "doctor", displayName: "Bác sĩ thử nghiệm" };
function fixture() {
  const rows = new Map(), flows = new Map(), keys = new Map(), calls = [];
  const collections = new Map([[COLLECTION, rows]]);
  function records(collection) {
    if (!collections.has(collection)) collections.set(collection, new Map());
    return collections.get(collection);
  }
  const behavior = { create: "ok", complete: "sync", definitions: true, workflowRead: true, lookup: true, target: "Bệnh viện thử nghiệm", patch: "ok", etag: true };
  const json = (value, etag) => ({ json: async () => structuredClone(value), headers: new Headers(etag ? { etag } : {}) });
  const etag = row => `"${row.version}"`;
  const sdk = {
    request: async (path, options = {}) => {
      calls.push(["request", path, options]);
      if (path.startsWith("/v2/data/")) {
        const url = new URL(path, "https://core.example.test");
        const [, , , collection, id] = url.pathname.split("/");
        const store = records(collection);
        if (!id) {
          const filter = url.searchParams.get("where[admissionId]");
          const items = [...store.values()].filter(row => !filter || filter === `eq:${JSON.stringify(row.data.admissionId)}`);
          return json({ items: items.slice(0, Number(url.searchParams.get("limit"))) });
        }
        if (!store.has(id)) throw { status: 404 };
        if (options.method !== "PATCH") return json(store.get(id), behavior.etag ? etag(store.get(id)) : null);
        await behavior.beforePatch?.();
        const row = store.get(id);
        if (options.ifMatch !== etag(row)) throw { status: 412, code: "precondition_failed" };
        if (behavior.patch === "lost-before") { behavior.patch = "ok"; throw Error("response lost"); }
        const updated = { ...row, data: structuredClone(options.json.data), version: row.version + 1 };
        store.set(id, updated);
        if (behavior.patch === "lost-after") { behavior.patch = "ok"; throw Error("response lost"); }
        return json(updated, etag(updated));
      }
      if (path.startsWith("/v1/workflows/tasks?")) return json({ items: [...flows.values()]
        .filter(flow => flow.status === "running")
        .map(flow => ({ taskId: `task-${flow.id}`, executionId: flow.id, stepKey: "waiting" })) });
      const id = path.split("/").at(path.endsWith("/complete") ? -2 : -1);
      if (!behavior.workflowRead) throw Error("engine unavailable");
      const flow = flows.get(id); if (!flow) throw Error("unknown workflow");
      if (options.method === "POST") {
        if (behavior.complete === "accepted") flow.pendingCompletion = 1;
        else flow.status = "completed";
        calls.push(["complete", id, options]);
      } else if (flow.pendingCompletion !== undefined) {
        if (flow.pendingCompletion > 0) flow.pendingCompletion--;
        else { flow.status = "completed"; delete flow.pendingCompletion; }
      }
      return json(flow);
    },
    createRecord: async (collection, data, idempotencyKey) => {
      calls.push(["create", collection, idempotencyKey]);
      if (behavior.create === "core-error") { behavior.create = "ok"; throw Object.assign(new Error("schema_violation"), { status: 422, code: "schema_violation" }); }
      if (behavior.create === "lost-before") { behavior.create = "ok"; throw Error("unknown create outcome"); }
      const row = { id: randomUUID(), data: structuredClone(data), created_at: "2026-11-17T08:00:00.000Z", version: 1 };
      records(collection).set(row.id, row);
      if (behavior.create === "lost-after") { behavior.create = "ok"; throw Error("response lost"); }
      return structuredClone(row);
    },
    workflowDefinitions: async () => ({ items: behavior.definitions ? [{ id: "definition-1", key: WORKFLOW_KEY }] : [] }),
    startWorkflow: async (definitionId, input, key) => {
      calls.push(["start", definitionId, input, key]);
      if (!keys.has(key)) { const id = randomUUID(); keys.set(key,id); flows.set(id,{id,definitionId,input,status:"running"}); }
      return structuredClone(flows.get(keys.get(key)));
    },
  };
  const lookupReferral = async input => {
    calls.push(["lookup", input]); if (!behavior.lookup) throw new ReferralError(403,"subject_consent_required");
    return { referral: { urgency: "urgent", fromFacility: "Trạm giả lập", toFacility: behavior.target, diagnosis: "never stored" } };
  };
  const build = () => createAdmissions({ junctura:sdk, appId, facility:"Bệnh viện thử nghiệm", lookupReferral });
  return { admissions:build(), build, rows, flows, calls, behavior, sdk, records };
}
test("validates physical identity acknowledgement and never accepts caller-supplied workflow/priority", () => {
  for (const changed of [{identityConfirmed:false},{patientName:""},{birthYear:1899},{birthYear:9999},{sex:"other"},{workflowId:"injected"},{urgency:"emergency"}]) assert.throws(() => validateAdmission({...body,...changed}), {code:"invalid_admission"});
  assert.equal(admissionKey(appId,subject,"CT-TEST"),admissionKey(appId,subject,"CT-TEST"));
  assert.notEqual(admissionKey(appId,subject,"CT-OTHER"),admissionKey(appId,subject,"CT-TEST"));
});
test("fresh consent gates admission, data uses Core private collection and workflow gets only opaque key", async () => {
  const f=fixture(); f.behavior.lookup=false;
  await assert.rejects(f.admissions.admit(body,actor),{code:"subject_consent_required"}); assert.equal(f.flows.size,0); assert.equal(f.rows.size,0);
  f.behavior.lookup=true; const result=await f.admissions.admit(body,actor);
  assert.equal(result.created,true); assert.equal(result.admission.status,"waiting");
  const start=f.calls.find(call=>call[0]==="start"); assert.deepEqual(start[2],{admissionKey:start[3]});
  const create=f.calls.find(call=>call[0]==="create"); assert.equal(create[1],COLLECTION); assert.equal(create[2],start[3]);
  const data=[...f.rows.values()][0].data; assert.ok(!("diagnosis" in data)); assert.deepEqual(data.createdBy,actor);
});
test("double clicks and restart replays keep one record and one Core workflow", async () => {
  const f=fixture(); const values=await Promise.all([f.admissions.admit(body,actor),f.admissions.admit(body,actor)]);
  assert.equal(values[0].admission.id,values[1].admission.id); assert.equal(values[1].created,false);
  assert.equal(f.rows.size,1); assert.equal(f.flows.size,1);
  const restarted=await f.build().admit(body,actor); assert.equal(restarted.admission.id,values[0].admission.id);
});
test("Core 0.3 write refusals keep their status and error code", async () => {
  const f=fixture(); f.behavior.create="core-error";
  await assert.rejects(f.admissions.admit(body,actor),{status:422,code:"schema_violation"});
  assert.equal(f.rows.size,0);
});

test("reconciles a lost create response and recovers workflow-before-record failure with the same key", async () => {
  const after=fixture(); after.behavior.create="lost-after";
  assert.equal((await after.admissions.admit(body,actor)).admission.status,"waiting"); assert.equal(after.rows.size,1);
  const before=fixture(); before.behavior.create="lost-before";
  await assert.rejects(before.admissions.admit(body,actor),{code:"admission_pending"}); assert.equal(before.rows.size,0); assert.equal(before.flows.size,1);
  await before.build().admit(body,actor); assert.equal(before.flows.size,1); assert.equal(before.rows.size,1);
});
test("wrong destination, missing workflow and capacity fail before claiming admission", async () => {
  const target=fixture();target.behavior.target="Bệnh viện khác";await assert.rejects(target.admissions.admit(body,actor),{code:"wrong_destination"});assert.equal(target.rows.size,0);
  const missing=fixture();missing.behavior.definitions=false;await assert.rejects(missing.admissions.admit(body,actor),{code:"admission_workflow_missing"});assert.equal(missing.flows.size,0);
  const full=fixture();await full.admissions.admit(body,actor);const first=[...full.rows.values()][0];for(let i=0;i<99;i++){const id=randomUUID();full.rows.set(id,{...first,id});}
  await assert.rejects(full.admissions.admit({...body,referralId:"CT-NEW"},actor),{code:"admission_capacity_reached"});
  assert.equal((await full.admissions.list()).atCapacity,true);
});
test("call action is authorized by own Core record and workflow is authoritative/idempotent", async () => {
  const f=fixture();const {admission}=await f.admissions.admit(body,actor);
  await assert.rejects(f.admissions.call(randomUUID()),{code:"admission_not_found"});
  assert.equal((await f.admissions.call(admission.id)).admission.status,"called");
  assert.equal((await f.admissions.call(admission.id)).admission.status,"called");
  const completions=f.calls.filter(call=>call[0]==="complete"); assert.equal(completions.length,1);
  assert.match(completions[0][2].json.taskId,/^task-/); assert.match(completions[0][2].idempotencyKey,/^[0-9a-f-]{36}$/);
  assert.equal((await f.build().list()).items[0].status,"called");
});
test("asynchronous 202 completion is reconciled before the call returns", async () => {
  const f=fixture(); f.behavior.complete="accepted"; const {admission}=await f.admissions.admit(body,actor);
  assert.equal((await f.admissions.call(admission.id)).admission.status,"called");
  assert.equal(f.calls.filter(call=>call[0]==="complete").length,1);
  assert.equal([...f.flows.values()][0].status,"completed");
});

test("engine outage never becomes waiting; cancelled workflows cannot be called", async () => {
  const f=fixture();const {admission}=await f.admissions.admit(body,actor);f.behavior.workflowRead=false;
  assert.equal((await f.admissions.list()).items[0].status,"unavailable");await assert.rejects(f.admissions.call(admission.id),{code:"admissions_unavailable"});
  f.behavior.workflowRead=true;[...f.flows.values()][0].status="cancelled";await assert.rejects(f.admissions.call(admission.id),{code:"admission_cancelled"});
});
test("refuses mismatched workflow linkage instead of completing an unrelated process", async () => {
  const f=fixture();const {admission}=await f.admissions.admit(body,actor);[...f.flows.values()][0].input={admissionKey:randomUUID()};
  await assert.rejects(f.admissions.call(admission.id),{code:"invalid_admission_workflow"});assert.equal(f.calls.some(call=>call[0]==="complete"),false);
});

const cancellation = { reason: "Người bệnh xin về" };
const noteInput = admissionId => ({ admissionId, requestId: randomUUID(), reason: "Lý do khám", findings: "Kết quả khám",
  diagnosis: { name: "Nhận định giả lập" }, plan: "Theo dõi" });

test("only a called admission can be completed, and completion is durable and idempotent", async () => {
  const f = fixture();
  const { admission: { id } } = await f.admissions.admit(body, actor);
  await assert.rejects(f.admissions.complete(id, actor), { status: 409, code: "admission_status_conflict" });
  await f.admissions.call(id);
  f.behavior.etag = false;
  await assert.rejects(f.admissions.complete(id, actor), { status: 503 });
  f.behavior.etag = true;
  f.behavior.patch = "lost-before";
  await assert.rejects(f.admissions.complete(id, actor), { status: 503, code: "admission_status_pending" });
  const result = await f.admissions.complete(id, actor);
  assert.equal(result.admission.status, "done");
  assert.deepEqual(f.rows.get(id).data.outcome.changedBy, actor);
  f.behavior.workflowRead = false;
  const restarted = f.build();
  assert.deepEqual(await restarted.complete(id, actor), result);
  assert.deepEqual(await restarted.call(id), result);
  assert.deepEqual((await restarted.list()).items, [result.admission]);
  await assert.rejects(restarted.cancel(id, cancellation, actor), { status: 409, code: "admission_status_conflict" });
  assert.equal(f.rows.get(id).version, 2);
});

test("waiting and called admissions can be cancelled with a validated durable reason", async () => {
  const f = fixture();
  for (const [status, reason] of [["waiting", "AB\nCD"], ["called", "đ".repeat(200)]]) {
    const { admission: { id } } = await f.admissions.admit({ ...body, referralId: `CT-${status}` }, actor);
    if (status === "called") await f.admissions.call(id);
    for (const invalid of [null, {}, [reason], { reason: "    " }, { reason: " ABCD " }, { reason: "a".repeat(201) },
      { reason: "bad\u0000reason" }, { reason: "abc\ud800def" }, { reason, ignored: true }]) {
      await assert.rejects(f.admissions.cancel(id, invalid, actor), { status: 400, code: "invalid_cancellation_reason" });
    }
    assert.equal((await f.admissions.get(id)).status, status);
    f.behavior.patch = "lost-after";
    const result = await f.admissions.cancel(id, { reason: ` ${reason} ` }, actor);
    assert.equal(result.admission.status, "cancelled");
    assert.equal(result.admission.cancellationReason, reason);
    const restarted = f.build();
    assert.deepEqual(await restarted.cancel(id, { reason }, actor), result);
    await assert.rejects(restarted.cancel(id, cancellation, actor), { status: 409, code: "admission_status_conflict" });
    await assert.rejects(restarted.complete(id, actor), { status: 409, code: "admission_status_conflict" });
    await assert.rejects(restarted.call(id), { status: 409, code: "admission_cancelled" });
    assert.equal(f.rows.get(id).version, 2);
  }
});

test("competing terminal writes from separate instances cannot overwrite each other", async () => {
  const f = fixture();
  const { admission: { id } } = await f.admissions.admit(body, actor);
  await f.admissions.call(id);
  const patchesReady = Promise.withResolvers();
  let patches = 0;
  f.behavior.beforePatch = () => {
    if (++patches === 2) patchesReady.resolve();
    return patchesReady.promise;
  };
  const results = await Promise.allSettled([f.admissions.complete(id, actor), f.build().cancel(id, cancellation, actor)]);
  const stored = await f.admissions.get(id);
  assert.equal(patches, 2);
  assert.deepEqual(results.find(value => value.status === "fulfilled")?.value, { admission: stored });
  assert.equal(results.find(value => value.status === "rejected")?.reason.code, "admission_status_conflict");
  assert.equal(f.rows.get(id).version, 2);
});

test("cancellation checks all matching notes and shares the note writer's lock", async () => {
  const f = fixture();
  const examinations = createExaminations({ junctura: f.sdk, admissions: f.admissions });
  const { admission: { id } } = await f.admissions.admit(body, actor);
  await f.admissions.call(id);
  const [saved, cancelled] = await Promise.allSettled([examinations.save(noteInput(id), actor), f.admissions.cancel(id, cancellation, actor)]);
  assert.equal(saved.value.created, true);
  assert.equal(cancelled.reason.code, "admission_has_exam_notes");
  const stored = f.records(EXAM_NOTES);
  const note = stored.get(saved.value.note.id);
  stored.delete(note.id);
  for (let i = 0; i < 100; i++) stored.set(randomUUID(), { ...note, data: { ...note.data, admissionId: randomUUID() } });
  stored.set(note.id, note);
  await assert.rejects(f.admissions.cancel(id, cancellation, actor), { code: "admission_has_exam_notes" });
  assert.equal((await f.admissions.get(id)).status, "called");
  const other = (await f.admissions.admit({ ...body, referralId: "CT-OTHER" }, actor)).admission.id;
  await f.admissions.call(other);
  const [first, second] = await Promise.allSettled([f.admissions.cancel(other, cancellation, actor), examinations.save(noteInput(other), actor)]);
  assert.equal(first.value.admission.status, "cancelled");
  assert.equal(second.reason.code, "patient_not_called");
});

test("completed examinations remain readable and support prescriptions and costs, while cancelled visits reject examination access", async () => {
  const f = fixture();
  const examinations = createExaminations({ junctura: f.sdk, admissions: f.admissions,
    lookupSummary: async patientSubject => ({ patientSubject, summary: {} }) });
  const drug = { name: "Clopidogrel", strength: "75 mg" };
  const now = () => new Date("2026-11-17T08:00:00Z");
  const prescriptions = createPrescriptions({ junctura: f.sdk, examinations, catalog: [drug], now, lookupAllergies: async () => ({
    executionId: randomUUID(), receivedAt: now().toISOString(), summary: { allergyState: "none-known", allergies: [], updatedAt: now().toISOString() },
  }) });
  const costs = createCosts({ junctura: f.sdk, examinations });
  const { admission: { id: admissionId } } = await f.admissions.admit(body, actor);
  await f.admissions.call(admissionId);
  const { note } = await examinations.save(noteInput(admissionId), actor);
  const rxInput = { admissionId, noteId: note.id, requestId: randomUUID(), items: [{ ...drug, quantity: 1, instructions: "Giả lập" }],
    validDays: 7, reviewConfirmed: true, overrideReason: "" };
  const costInput = { admissionId, noteId: note.id, requestId: randomUUID(), items: [{ description: "Khoản thử", quantity: 1, unitPriceVnd: 1000 }], confirmed: true };
  assert.equal((await prescriptions.issue(rxInput, actor)).created, true);
  assert.equal((await costs.create(costInput, actor)).created, true);
  await f.admissions.complete(admissionId, actor);
  assert.deepEqual((await examinations.open({ admissionId })).notes, [note]);
  assert.equal((await examinations.summary({ admissionId })).patientSubject, subject);
  await assert.rejects(examinations.save(noteInput(admissionId), actor), { code: "patient_not_called" });
  assert.equal((await prescriptions.open({ admissionId })).admission.status, "done");
  assert.equal((await costs.open({ admissionId })).admission.status, "done");
  assert.equal((await prescriptions.issue({ ...rxInput, requestId: randomUUID() }, actor)).created, true);
  assert.equal((await costs.create({ ...costInput, requestId: randomUUID() }, actor)).created, true);
  const cancelled = (await f.admissions.admit({ ...body, referralId: "CT-CANCEL" }, actor)).admission.id;
  await f.admissions.cancel(cancelled, cancellation, actor);
  await assert.rejects(examinations.open({ admissionId: cancelled }), { status: 409, code: "patient_not_called" });
  await assert.rejects(examinations.save(noteInput(cancelled), actor), { code: "patient_not_called" });
  await assert.rejects(prescriptions.issue({ ...rxInput, admissionId: cancelled }, actor), { code: "patient_not_called" });
  await assert.rejects(costs.create({ ...costInput, admissionId: cancelled }, actor), { code: "patient_not_called" });
});

test("terminal endpoints accept JSON for physicians only and return the updated admission", async () => {
  const f = fixture();
  const { admission: { id } } = await f.admissions.admit(body, actor);
  const other = (await f.admissions.admit({ ...body, referralId: "CT-OTHER" }, actor)).admission.id;
  await f.admissions.call(id);
  const staff = buildStaff({ users: [
    { ...actor, username: actor.subject, app: "junctura-hospital-b", role: "physician" },
    { subject: "reception", username: "reception", app: "junctura-hospital-b", role: "receptionist" },
  ] });
  const handler = createApp({ config: { issuer: "https://id.example.test" }, staff, admissions: f.admissions,
    verifier: async token => ({ sub: token, preferred_username: token, exp: Date.now() / 1000 + 60 }) });
  async function send(admissionId, action, payload, token = actor.subject) {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(payload))]), { method: "POST",
      url: `/api/admissions/${admissionId}/${action}`, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
    const response = {};
    const res = Object.assign(new EventEmitter(), { writeHead: code => { response.status = code; }, end: value => { response.body = JSON.parse(value); } });
    await handler(req, res);
    return response;
  }
  assert.equal((await send(id, "complete", {}, "reception")).status, 403);
  assert.equal((await send(other, "cancel", cancellation, "reception")).status, 403);
  assert.deepEqual(await send(id, "complete", { reason: "thừa" }), { status: 400, body: { error: "empty_object_required" } });
  assert.deepEqual(await send(other, "cancel", {}), { status: 400, body: { error: "invalid_cancellation_reason" } });
  const completed = await send(id, "complete", {});
  assert.equal(completed.status, 200);
  assert.equal(completed.body.admission.status, "done");
  const cancelled = await send(other, "cancel", cancellation);
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.admission.status, "cancelled");
  assert.equal(cancelled.body.admission.cancellationReason, cancellation.reason);
});
