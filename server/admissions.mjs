// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { buildEncounter, buildPatient, readBundle, readEncounter, readPatient } from "@junctura/health-contracts/fhir";
import { HOSPITAL_B, HL7, entriesFor, ref } from "./fhir.mjs";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { isCoreError } from "./core.mjs";
import { validateLookup, ReferralError } from "./referrals.mjs";
export const COLLECTION = "hospital_b_admissions_v1";
export const EXAM_NOTES = "hospital_b_exam_notes_v1";
export const WORKFLOW_KEY = "junctura_hospital_b_intake_v1";
const KIND = "hospital-admission/v1";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export class AdmissionError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
// UUIDv5 namespace is the enrolled Hospital app; the same person/referral keeps the same Core idempotency key.
export function admissionKey(appId, subject, referralId) {
  const bytes = createHash("sha1").update(Buffer.from(appId.replaceAll("-", ""), "hex")).update(JSON.stringify([subject, referralId])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80; bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString("hex");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
export function validateAdmission(body, year = new Date().getFullYear()) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).filter(key => key !== "transferReviewed").sort().join(",") !== "birthYear,identityConfirmed,patientName,patientSubject,referralId,sex" ||
      (body.transferReviewed !== undefined && typeof body.transferReviewed !== "boolean")) throw new AdmissionError(400, "invalid_admission");
  const input = validateLookup({ patientSubject: body.patientSubject, referralId: body.referralId });
  const name = typeof body.patientName === "string" ? body.patientName.trim() : "";
  if (!name || name.length > 160 || !name.isWellFormed() || /[\u0000-\u001f\u007f]/u.test(name) || body.identityConfirmed !== true ||
      !["male", "female", "unknown"].includes(body.sex) || (body.birthYear !== null && (!Number.isInteger(body.birthYear) || body.birthYear < 1900 || body.birthYear > year))) throw new AdmissionError(400, "invalid_admission");
  return { ...input, patientName: name, birthYear: body.birthYear, sex: body.sex, ...(body.transferReviewed === true ? { transferReviewed: true } : {}) };
}
function identity(data) {
  const patient = data.fhir?.patient;
  return patient ? {
    patientName: patient.name?.[0]?.text, birthYear: patient.birthDate ? Number(patient.birthDate.slice(0, 4)) : null,
    sex: patient.gender,
  } : { patientName: data.patientName, birthYear: data.birthYear, sex: data.sex };
}
function validCancellationReason(reason) {
  if (typeof reason !== "string" || !reason.isWellFormed() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(reason)) return false;
  const length = [...reason].length;
  return length >= 5 && length <= 200;
}
function referralProfile(bundle, referralId) {
  const request = entriesFor(bundle, "ServiceRequest").find(item => item.id === referralId);
  return request?.basedOn?.length ? "transfer-summary" : "referral-summary";
}
export function createAdmissions({ junctura, appId, facility, lookupReferral, intake }) {
  // Explicitly one Hospital writer process in this bounded demo. Core owns durable records and workflow reservations.
  let tail = Promise.resolve();
  const serial = fn => { const result = tail.then(fn); tail = result.catch(() => {}); return result; };
  const guard = async fn => {
    if (!junctura || !uuid.test(appId ?? "")) throw new AdmissionError(503, "admissions_not_configured");
    try { return await fn(); } catch (error) {
      if (error instanceof AdmissionError || error instanceof ReferralError || isCoreError(error)) throw error;
      throw new AdmissionError(503, "admissions_unavailable");
    }
  };
  function checked(row) {
    const d = row?.data;
    if (!uuid.test(row?.id ?? "") || d?.kind !== KIND || !uuid.test(d.operationId ?? "") || typeof d.workflowId !== "string" ||
        typeof d.definitionId !== "string" || !["routine", "urgent", "emergency"].includes(d.urgency) ||
        typeof identity(d).patientName !== "string" || !uuid.test(d.patientSubject ?? "") || typeof d.referralId !== "string" ||
        d.operationId !== admissionKey(appId, d.patientSubject, d.referralId)) throw new AdmissionError(502, "invalid_admission_record");
    if (d.outcome !== undefined && !(d.outcome?.status === "done" ||
        (d.outcome?.status === "cancelled" && validCancellationReason(d.outcome.reason)))) throw new AdmissionError(502, "invalid_admission_record");
    if (d.fhir) {
      try {
        readPatient(d.fhir.patient);
        readEncounter(d.fhir.encounter);
        readBundle(d.fhir.referral, referralProfile(d.fhir.referral, d.referralId));
        readBundle(d.fhir.allergies, "allergy-list");
      } catch { throw new AdmissionError(502, "invalid_admission_record"); }
    }
    return row;
  }
  async function records() {
    const listing = await (await junctura.request(`/v2/data/${COLLECTION}?limit=100`)).json();
    if (!Array.isArray(listing.items)) throw new AdmissionError(502, "invalid_admission_record");
    const rows = listing.items.map(checked).sort((a,b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    const unique = new Map();
    for (const row of rows) {
      const old = unique.get(row.data.operationId);
      if (old && old.data.workflowId !== row.data.workflowId) throw new AdmissionError(502, "invalid_admission_record");
      if (!old) unique.set(row.data.operationId, row);
    }
    return { rows: [...unique.values()], atCapacity: listing.items.length >= 100 };
  }
  async function readExecution(row) {
    const d = row.data;
    const flow = await (await junctura.request(`/v1/workflows/executions/${encodeURIComponent(d.workflowId)}`)).json();
    if (flow.definitionId !== d.definitionId || flow.input?.admissionKey !== d.operationId || !["running", "completed", "cancelled"].includes(flow.status)) throw new AdmissionError(502, "invalid_admission_workflow");
    return flow;
  }
  async function waitingTask(executionId) {
    const page = await (await junctura.request(`/v1/workflows/tasks?definitionKey=${WORKFLOW_KEY}&limit=100`)).json();
    if (!Array.isArray(page.items)) throw new AdmissionError(502, "invalid_admission_workflow");
    return page.items.find(item => item.executionId === executionId && typeof item.taskId === "string")?.taskId;
  }
  async function view(row) {
    checked(row);
    const d = row.data;
    const status = d.referralTask && !d.referralAccepted ? "unavailable" : d.outcome?.status ?? { running: "waiting", completed: "called", cancelled: "cancelled" }[(await readExecution(row)).status];
    return { id: row.id, patientSubject: d.patientSubject, ...identity(d),
      referralId: d.referralId, ...(d.fhir ? { fhirPatientId: d.fhir.patient.id } : {}), fromFacility: d.fromFacility, toFacility: d.toFacility, urgency: d.urgency, admittedAt: row.created_at,
      status, ...(d.outcome?.status === "cancelled" ? { cancellationReason: d.outcome.reason } : {}) };
  }
  const recordPath = id => `/v2/data/${COLLECTION}/${id}`;
  async function ownRecord(id) {
    if (!uuid.test(id ?? "")) throw new AdmissionError(400, "invalid_admission_id");
    try {
      const response = await junctura.request(recordPath(id));
      return { row: checked(await response.json()), etag: response.headers?.get("etag") };
    }
    catch (error) { if (error.status === 404) throw new AdmissionError(404, "admission_not_found"); throw error; }
  }
  async function updateAdmission(id, project) {
    const { row, etag } = await ownRecord(id);
    const data = project(row.data);
    if (!data) return row;
    if (!etag || !/^"[^"]+"$/.test(etag)) throw new AdmissionError(503, "admissions_unavailable");
    try {
      return checked(await (await junctura.request(recordPath(id), {
        method: "PATCH", ifMatch: etag, json: { data },
      })).json());
    } catch (error) {
      if (isCoreError(error) && ![412, 428].includes(error.status) && error.status < 500) throw error;
      const { row: fresh } = await ownRecord(id);
      if (!project(fresh.data)) return fresh;
      throw new AdmissionError(503, "admission_status_pending");
    }
  }
  async function receive(row) {
    if (!row.data.referralTask || row.data.referralAccepted) return row;
    const { fhir, referralId } = row.data;
    const isTransfer = fhir && referralProfile(fhir.referral, referralId) === "transfer-summary";
    await intake.accept(row.data.referralTask, isTransfer ? referralId : undefined);
    return updateAdmission(row.id, data => data.referralAccepted ? null : { ...data, referralAccepted: true });
  }
  async function transition(id, status, actor, reason) {
    const { row, etag } = await ownRecord(id);
    const matches = record => record.data.outcome?.status === status && record.data.outcome.reason === reason;
    if (matches(row)) return { admission: await view(row) };
    const current = await view(row);
    if (status === "done" ? current.status !== "called" : !["waiting", "called"].includes(current.status))
      throw new AdmissionError(409, "admission_status_conflict");
    if (!etag || !/^"[^"]+"$/.test(etag)) throw new AdmissionError(503, "admissions_unavailable");
    if (status === "cancelled") {
      const query = new URLSearchParams({ limit: "1", "where[admissionId]": `eq:${JSON.stringify(id)}` });
      const notes = await (await junctura.request(`/v2/data/${EXAM_NOTES}?${query}`)).json();
      if (!Array.isArray(notes.items)) throw new AdmissionError(502, "invalid_note_record");
      if (notes.items.length) throw new AdmissionError(409, "admission_has_exam_notes");
    }
    const outcome = { status, changedAt: new Date().toISOString(), changedBy: { subject: actor.subject, displayName: actor.displayName },
      ...(status === "cancelled" ? { reason } : {}) };
    const fhir = row.data.fhir;
    const data = { ...row.data, outcome };
    if (fhir) data.fhir = { ...fhir, encounter: buildEncounter({
      ...fhir.encounter, status: status === "done" ? "finished" : "cancelled",
      period: { ...fhir.encounter.period, end: outcome.changedAt },
    }) };
    try {
      const updated = await (await junctura.request(recordPath(id), {
        method: "PATCH", ifMatch: etag, json: { data },
      })).json();
      return { admission: await view(updated) };
    } catch (error) {
      const stale = error.status === 412 || error.status === 428;
      if (!stale && isCoreError(error) && error.status < 500) throw error;
      const { row: fresh } = await ownRecord(id);
      if (matches(fresh)) return { admission: await view(fresh) };
      if (stale || fresh.data.outcome) throw new AdmissionError(409, "admission_status_conflict");
      throw new AdmissionError(503, "admission_status_pending");
    }
  }
  return {
    withWriteLock: serial,
    get: id => guard(async () => view((await ownRecord(id)).row)),
    list: () => guard(async () => {
      const { rows, atCapacity } = await records(); const items = [];
      // Bounded batches protect the Core engine from a 100-request burst.
      for (let i = 0; i < rows.length; i += 5) items.push(...await Promise.all(rows.slice(i,i+5).map(async row => {
        try { return await view(row); } catch { const d = row.data; return { id: row.id, patientSubject: d.patientSubject, patientName: d.patientName,
          birthYear: d.birthYear, sex: d.sex, referralId: d.referralId, urgency: d.urgency, admittedAt: row.created_at, status: "unavailable" }; }
      })));
      const rank = { emergency: 0, urgent: 1, routine: 2 };
      items.sort((a,b) => rank[a.urgency] - rank[b.urgency] || a.admittedAt.localeCompare(b.admittedAt) || a.id.localeCompare(b.id));
      return { items, atCapacity, limit: 100 };
    }),
    admit: (body, actor, signal) => serial(() => guard(async () => {
      const input = validateAdmission(body);
      const key = admissionKey(appId, input.patientSubject, input.referralId);
      const listing = await records();
      const prior = listing.rows.find(row => row.data.operationId === key);
      if (prior) return { admission: await view(await receive(prior)), created: false };
      if (listing.atCapacity) throw new AdmissionError(409, "admission_capacity_reached");
      const result = await lookupReferral({ patientSubject: input.patientSubject, referralId: input.referralId }, signal);
      if (result.referral.toFacility.normalize("NFC").trim() !== (result.bundle ? HOSPITAL_B : facility.normalize("NFC").trim())) throw new AdmissionError(409, "wrong_destination");
      const profile = result.bundle && referralProfile(result.bundle, input.referralId);
      if (profile === "transfer-summary" && input.transferReviewed !== true) {
        throw new AdmissionError(400, "transfer_review_required");
      }
      signal?.throwIfAborted();
      const referralTask = intake ? await intake.receiveTask(result) : undefined;
      let fhir;
      if (result.bundle) {
        const [sourcePatient] = entriesFor(result.bundle, "Patient");
        const patient = buildPatient({
          id: sourcePatient.id, name: [{ text: input.patientName }], gender: input.sex,
          ...(input.birthYear ? { birthDate: String(input.birthYear) } : {}),
        });
        const encounter = buildEncounter({
          id: key, class: { system: HL7 + "v3-ActCode", code: "AMB" }, status: "arrived",
          subject: ref("Patient", patient.id), serviceProvider: ref("Organization", HOSPITAL_B),
          period: { start: result.receivedAt },
        });
        fhir = { patient, encounter, referral: readBundle(result.bundle, profile),
          allergies: readBundle(result.allergies, "allergy-list") };
      }
      const definitions = await junctura.workflowDefinitions();
      const matches = definitions.items?.filter(item => item.key === WORKFLOW_KEY) ?? [];
      if (matches.length !== 1) throw new AdmissionError(503, "admission_workflow_missing");
      const definitionId = matches[0].id;
      const flow = await junctura.startWorkflow(definitionId, { admissionKey: key }, key);
      if (typeof flow.id !== "string" || flow.definitionId !== definitionId) throw new AdmissionError(502, "invalid_admission_workflow");
      const data = { kind: KIND, operationId: key, ...(fhir ? { patientSubject: input.patientSubject, referralId: input.referralId } : input), urgency: result.referral.urgency,
        fromFacility: result.referral.fromFacility, toFacility: result.referral.toFacility,
        workflowId: flow.id, definitionId, ...(referralTask ? { referralTask } : {}), ...(fhir ? { fhir } : {}), createdBy: { subject: actor.subject, displayName: actor.displayName } };
      let row;
      try { row = await junctura.createRecord(COLLECTION, data, key); }
      catch (error) {
        if (isCoreError(error) && error.status < 500) throw error;
        // A lost response may have committed. Reconcile, never blindly retry a write.
        row = (await records()).rows.find(item => item.data.operationId === key);
        if (!row) throw new AdmissionError(503, "admission_pending");
      }
      return { admission: await view(await receive(row)), created: true };
    })),
    call: id => serial(() => guard(async () => {
      const { row } = await ownRecord(id); let current = await view(row);
      if (current.status === "cancelled") throw new AdmissionError(409, "admission_cancelled");
      if (current.status === "waiting") {
        const taskId = await waitingTask(row.data.workflowId);
        if (!taskId) throw new AdmissionError(409, "admission_task_unavailable");
        const key = admissionKey(appId, row.data.operationId, "call");
        await (await junctura.request(`/v1/workflows/executions/${encodeURIComponent(row.data.workflowId)}/complete`,
          { method: "POST", json: { taskId }, idempotencyKey: key })).json();
        // 0.3 commits completion asynchronously and answers 202.
        for (let attempt = 0; attempt < 10; attempt++) {
          if ((await readExecution(row)).status !== "running") break;
          await delay(250);
        }
        current = await view((await ownRecord(id)).row);
      }
      if (current.status === "called" && row.data.fhir) {
        const active = await updateAdmission(id, data => {
          if (data.fhir.encounter.status !== "arrived" || data.outcome) return null;
          return { ...data, fhir: { ...data.fhir, encounter: buildEncounter({ ...data.fhir.encounter, status: "in-progress" }) } };
        });
        current = await view(active);
      }
      return { admission: current };
    })),
    complete: (id, actor) => serial(() => guard(() => transition(id, "done", actor))),
    cancel: (id, body, actor) => serial(() => guard(() => {
      const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
      if (!body || Array.isArray(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, "reason") || !validCancellationReason(reason))
        throw new AdmissionError(400, "invalid_cancellation_reason");
      return transition(id, "cancelled", actor, reason);
    })),
  };
}
