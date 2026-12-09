// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { setTimeout as delay } from "node:timers/promises";
import { buildBundle, buildEncounter, buildServiceRequest, readBundle, readServiceRequest } from "@junctura/health-contracts/fhir";
import { AdmissionError, COLLECTION as ADMISSIONS, admissionKey } from "./admissions.mjs";
import { validateLookup } from "./referrals.mjs";
import { HOSPITAL_A, HOSPITAL_B, HL7, entriesFor, ref, storedTextConcept } from "./fhir.mjs";

const WORKFLOW = "junctura_chuyen_tuyen";
const COLLECTION = "hospital_b_fhir_transfers";
const RECEIVE = "tiep-nhan-b";
const TRANSFER = "chuyen-vien-b";
const reasons = new Set(["qua-tai", "nguoi-benh-yeu-cau"]);
function referralIdOf(input) {
  if (input?.serviceRequest) {
    const request = readServiceRequest(input.serviceRequest);
    if (!["active", "completed"].includes(request.status)) return undefined;
    return request.id;
  }
  return input?.referralId ?? input?.ma_ho_so;
}
const taskStep = task => task.stepKey ?? task.taskDefinitionKey ?? task.stepId ?? task.activityId ?? task.nodeId;
const unavailable = () => new AdmissionError(503, "referral_workflow_unavailable");
const notFound = () => new AdmissionError(404, "referral_not_found");

const readStoredTransfer = bundle => readBundle({
  ...bundle,
  entry: bundle.entry.map(entry => entry.resource.code &&
    ["Condition", "AllergyIntolerance"].includes(entry.resource.resourceType)
    ? { ...entry, resource: { ...entry.resource, code: storedTextConcept(entry.resource.code) } }
    : entry),
}, "transfer-summary");

export function createIntake({ junctura, appId, lookupReferral, now = () => new Date() }) {
  const json = async (path, options) => (await junctura.request(path, options)).json();
  const executionPath = id => `/v1/workflows/executions/${encodeURIComponent(id)}`;
  let writes = Promise.resolve();
  function serialize(work) {
    const result = writes.then(work);
    writes = result.catch(() => {});
    return result;
  }
  async function tasks() {
    const items = [];
    const seen = new Set();
    let cursor;
    do {
      const query = new URLSearchParams({ definitionKey: WORKFLOW, limit: "100" });
      if (cursor) query.set("cursor", cursor);
      const page = await json(`/v1/workflows/tasks?${query}`);
      if (!Array.isArray(page.items)) throw unavailable();
      items.push(...page.items.filter(task => [RECEIVE, TRANSFER].includes(taskStep(task)) &&
        typeof task.taskId === "string" && typeof task.executionId === "string"));
      cursor = page.nextCursor;
      if (cursor && (typeof cursor !== "string" || seen.has(cursor))) throw unavailable();
      seen.add(cursor);
    } while (cursor);
    return items;
  }
  // Core returns an execution as { id, definitionId, status, input, dueAt }: completion variables are
  // never read back. Only this hospital's steps are listed, so a running task here is ours. Its input is
  // the clinic's original referral: when that names this hospital it is a direct referral, otherwise
  // the case reached us as a transfer whose id lives only in the sender's transfer-summary.
  async function waiting() {
    const tasksById = new Map();
    for (const task of await tasks()) tasksById.set(task.executionId, task);
    const pending = [...tasksById.values()];
    const result = [];
    for (let i = 0; i < pending.length; i += 5) {
      result.push(...await Promise.all(pending.slice(i, i + 5).map(async task => {
        const flow = await json(executionPath(task.executionId));
        const rootId = referralIdOf(flow?.input);
        const known = flow?.variables?.transferId;
        const direct = !known && flow?.input?.donViNhan === HOSPITAL_B;
        return { task, flow, rootId, subject: flow?.input?.patientSubject ?? flow?.input?.dataSubject,
          referralId: known ?? (direct ? rootId : undefined), transfer: !direct };
      })));
    }
    return result.filter(({ flow, rootId }) => flow?.status === "running" && typeof rootId === "string");
  }
  // A transfer is matched by patient: the one case of this patient waiting here as a transfer whose
  // original referral is not the code typed in. The caller must still prove the transfer-summary chain
  // leads back to `rootId` before trusting it (see referrals.mjs `history`).
  async function matching({ referralId, patientSubject }, patientId, rootHint) {
    const own = (await waiting()).filter(row =>
      (!row.subject || row.subject === patientSubject) &&
      (!patientId || !row.flow.input.ma_benh_nhan || row.flow.input.ma_benh_nhan === patientId));
    let matches = own.filter(row => row.referralId === referralId);
    if (!matches.length) {
      matches = own.filter(row => row.transfer && row.referralId === undefined && row.subject === patientSubject &&
        row.rootId !== referralId && (!rootHint || row.rootId === rootHint));
    }
    if (matches.length > 1) throw notFound();
    return matches[0];
  }
  async function find(result) {
    const [patient] = entriesFor(result.bundle, "Patient");
    const match = await matching(result, patient.id, result.transferHistory?.[0]?.id);
    if (!match) throw notFound();
    return match.task;
  }
  async function complete(task, decision, fields = {}) {
    const idempotencyKey = admissionKey(appId, task.taskId, decision);
    try {
      // Core accepts only taskId/variables/records/output; decision and reason travel as variables.
      const variables = Object.fromEntries(Object.entries({ decision, ...fields })
        .filter(([, value]) => typeof value === "string" && value.length > 0));
      await json(`${executionPath(task.executionId)}/complete`,
        { method: "POST", json: { taskId: task.taskId, variables }, idempotencyKey });
    } catch (error) {
      if (error.code !== "task_already_completed") throw error;
      // Core does not return variables; when it does, a different earlier decision is still a conflict.
      const flow = await json(executionPath(task.executionId));
      if (flow.variables && (flow.variables.decision !== decision ||
          Object.entries(fields).some(([key, value]) => flow.variables[key] !== value))) throw error;
    }
    for (let i = 0; i < 10; i++) {
      if (!(await tasks()).some(item => item.taskId === task.taskId)) return;
      await delay(200);
    }
    throw unavailable();
  }
  async function transferRecord(transferId) {
    const query = new URLSearchParams({ limit: "2", "where[transferId]": `eq:${JSON.stringify(transferId)}` });
    const page = await json(`/v2/data/${COLLECTION}?${query}`);
    if (!Array.isArray(page.items) || page.items.length > 1) throw unavailable();
    return page.items[0];
  }
  async function transferContextOf(input) {
      // Without the transfer workflow installed there is no transfer collection: a direct referral still works.
      const match = await matching(input).catch(error => {
        if (error?.code === "invalid_query" || error?.code === "not_found") return undefined;
        throw error;
      });
      if (match?.transfer) {
        return { rootId: match.rootId, rootRequest: match.flow.input.serviceRequest };
      }
      if (match) return;
      const operationId = admissionKey(appId, input.patientSubject, input.referralId);
      const query = new URLSearchParams({ limit: "2", "where[operationId]": `eq:${JSON.stringify(operationId)}` });
      const page = await json(`/v2/data/${ADMISSIONS}?${query}`);
      if (!Array.isArray(page.items) || page.items.length > 1) throw unavailable();
      const data = page.items[0]?.data;
      if (!data?.referralAccepted || data.patientSubject !== input.patientSubject || data.referralId !== input.referralId) return;
      if (!data.fhir?.referral || !entriesFor(data.fhir.referral, "ServiceRequest")
        .some(request => request.id === input.referralId && request.basedOn?.length)) return;
      const flow = await json(executionPath(data.referralTask.executionId));
      return { rootId: referralIdOf(flow.input), rootRequest: flow.input.serviceRequest, alreadyAccepted: true };
  }
  return {
    transferContext: async input => transferContextOf(input).catch(error => {
      if (error?.code === "invalid_query" || error?.code === "not_found") return undefined;
      throw error;
    }),
    receiveTask: async result => {
      const task = await find(result);
      if (taskStep(task) !== RECEIVE) throw new AdmissionError(409, "admission_status_conflict");
      return { taskId: task.taskId, executionId: task.executionId };
    },
    accept: async (task, reviewedTransferId) => {
      await complete(task, "nhan", reviewedTransferId ? { reviewedTransferId } : {});
    },
    decide: (body, signal) => serialize(async () => {
      const input = validateLookup({ patientSubject: body?.patientSubject, referralId: body?.referralId });
      const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
      const transfer = body?.decision === "chuyen-vien";
      if (transfer ? body.destination !== HOSPITAL_A || !reasons.has(reason)
        : body?.decision !== "tra-lai" || body.destination !== undefined || !reason ||
          reason.length > 200 || !reason.isWellFormed() || /[\u0000-\u001f\u007f]/u.test(reason))
        throw new AdmissionError(400, "invalid_referral_decision");
      const transferId = transfer ? admissionKey(appId, input.patientSubject, `transfer:${input.referralId}`) : undefined;
      let row = transfer ? await transferRecord(transferId) : undefined;
      if (row && row.data.patientSubject !== input.patientSubject) throw notFound();
      if (row && row.data.reason !== reason) throw new AdmissionError(409, "referral_decision_conflict");
      if (row?.data.completed) return { decision: "chuyen-vien", transferId };
      const result = row ? null : await lookupReferral(input, signal);
      const original = result && entriesFor(result.bundle, "ServiceRequest").find(request => request.id === input.referralId);
      if (result && !original?.performer?.some(item => item.reference === ref("Organization", HOSPITAL_B).reference))
        throw new AdmissionError(409, "wrong_destination");
      if (!transfer) {
        const task = await find(result);
        if (taskStep(task) !== RECEIVE) throw notFound();
        await complete(task, "tra-lai", { reason });
        return { decision: "tra-lai" };
      }
      if (!row) {
        const closedAt = now().toISOString();
        const encounter = buildEncounter({
          id: transferId, status: "finished", class: { system: HL7 + "v3-ActCode", code: "AMB" },
          subject: original.subject, serviceProvider: ref("Organization", HOSPITAL_B),
          period: { start: closedAt, end: closedAt },
          hospitalization: { dischargeDisposition: { coding: [{ system: HL7 + "discharge-disposition", code: "other-hcf" }] } },
        }, "transfer-summary");
        const request = buildServiceRequest({
          id: transferId, status: "active", intent: "order", subject: original.subject,
          ...(original.priority ? { priority: original.priority } : {}),
          requester: ref("Organization", HOSPITAL_B), performer: [ref("Organization", HOSPITAL_A)],
          basedOn: [ref("ServiceRequest", original.id)], reasonCode: [{ text: reason }],
        }, "transfer-summary");
        const summary = buildBundle([
          ...entriesFor(result.bundle, "Patient"), encounter,
          ...entriesFor(result.bundle, "Condition"),
          ...entriesFor(result.allergies, "AllergyIntolerance"), request,
        ], "transfer-summary");
        let task = await find(result);
        if (taskStep(task) === RECEIVE) {
          await complete(task, "chuyen-vien");
          // Core applies completions through its outbox; the transfer step can appear a moment later.
          task = undefined;
          for (let i = 0; i < 10 && taskStep(task ?? {}) !== TRANSFER; i++) {
            if (i) await delay(200);
            try { task = await find(result); } catch (error) { if (error?.status !== 404) throw error; }
          }
          if (!task) throw notFound();
        }
        if (taskStep(task) !== TRANSFER) throw notFound();
        const { taskId, executionId } = task;
        row = await junctura.createRecord(COLLECTION,
          { transferId, patientSubject: input.patientSubject, reason, task: { taskId, executionId }, summary }, transferId);
      }
      const path = `/v2/data/${COLLECTION}/${encodeURIComponent(row.id)}`;
      const response = await junctura.request(path);
      const etag = response.headers.get("etag");
      if (!etag) throw unavailable();
      const current = (await response.json()).data;
      if (!current.completed) {
        const summary = readStoredTransfer(current.summary);
        await complete(current.task, reason, { donViNhan: HOSPITAL_A, transferId });
        await json(path, { method: "PATCH", ifMatch: etag,
          json: { data: { ...current, summary, completed: true } } });
      }
      return { decision: "chuyen-vien", transferId };
    }),
    summary: async (subject, transferId) => {
      const row = await transferRecord(transferId);
      if (!row?.data.completed || row.data.patientSubject !== subject) throw notFound();
      return readStoredTransfer(row.data.summary);
    },
  };
}
