// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { buildBundle, buildMedicationRequest, buildPatient, readBundle, readMedicationDispense } from "@junctura/health-contracts/fhir";
import { entriesFor, ref, storedTextConcept, writeFhir } from "./fhir.mjs";
import { ExaminationError } from "./previsit.mjs";
import { AdmissionError } from "./admissions.mjs";
import { isCoreError } from "./core.mjs";
import { findAllergyConflicts } from "./allergy-rules.mjs";
import drugs from "./registry-drugs.json" with { type: "json" };
export const COLLECTION = "hospital_b_prescriptions_v1";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DISPENSES = "hospital_b_fhir_dispenses";
export class PrescriptionError extends Error {
  constructor(status, code, check) {
    super(code);
    this.status = status;
    this.code = code;
    this.check = check;
  }
}
const exact = (v, keys) =>
  v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.keys(v).sort().join(",") === keys.sort().join(",");
const text = (v, max) =>
  typeof v === "string" &&
  v.trim().length > 0 &&
  v.length <= max &&
  v.isWellFormed() &&
  !/[\u0000-\u001f\u007f]/u.test(v);
const multiline = (v, max) =>
  typeof v === "string" &&
  v.trim().length > 0 &&
  v.length <= max &&
  v.isWellFormed() &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v);
export function loadPrescriptionCatalog() {
  return drugs.map(item => ({ ...item, strength: "Theo chỉ định" }));
}
export function validatePrescription(body, catalog, issue = false) {
  const keys = [
    "admissionId",
    "noteId",
    "items",
    "validDays",
    ...(issue ? ["requestId", "reviewConfirmed", "overrideReason"] : []),
  ];
  if (
    !exact(body, keys) ||
    !uuid.test(body.admissionId ?? "") ||
    !uuid.test(body.noteId ?? "") ||
    !Number.isInteger(body.validDays) ||
    body.validDays < 1 ||
    body.validDays > 30 ||
    !Array.isArray(body.items) ||
    body.items.length < 1 ||
    body.items.length > 20
  )
    throw new PrescriptionError(400, "invalid_prescription");
  const items = body.items.map((item) => {
    if (
      !exact(item, ["name", "strength", "quantity", "instructions"]) ||
      !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000 ||
      !text(item.name, 160) ||
      !text(item.strength, 80) ||
      !multiline(item.instructions, 240) ||
      !catalog.some(
        (entry) => entry.name === item.name && entry.strength === item.strength,
      )
    )
      throw new PrescriptionError(400, "invalid_prescription");
    return {
      name: item.name,
      strength: item.strength,
      quantity: item.quantity,
      instructions: item.instructions.trim(),
    };
  });
  if (
    new Set(items.map((item) => item.name + "|" + item.strength)).size !==
    items.length
  )
    throw new PrescriptionError(400, "duplicate_medicine");
  const value = {
    admissionId: body.admissionId,
    noteId: body.noteId,
    items,
    validDays: body.validDays,
  };
  if (issue) {
    if (
      !uuid.test(body.requestId ?? "") ||
      body.reviewConfirmed !== true ||
      typeof body.overrideReason !== "string" ||
      (body.overrideReason !== "" && !multiline(body.overrideReason, 500))
    )
      throw new PrescriptionError(400, "invalid_prescription");
    Object.assign(value, {
      requestId: body.requestId,
      reviewConfirmed: true,
      overrideReason: body.overrideReason.trim(),
    });
  }
  return value;
}
export const prescriptionCode = (id) =>
  `DT-${BigInt("0x" + id.replaceAll("-", ""))
    .toString(36)
    .toUpperCase()
    .padStart(25, "0")}`;
const same = (a, b) =>
  JSON.stringify([
    a.admissionId,
    a.noteId,
    a.items,
    a.validDays,
    a.overrideReason,
  ]) ===
  JSON.stringify([
    b.admissionId,
    b.noteId,
    b.items,
    b.validDays,
    b.overrideReason,
  ]);
const storedMedication = resource => ({
  ...resource,
  medicationCodeableConcept: storedTextConcept(resource.medicationCodeableConcept),
});
const readStoredDispense = row => readMedicationDispense(storedMedication(row.data));
export function createPrescriptions({
  junctura,
  examinations,
  lookupAllergies,
  catalog = [],
  hospitalId,
  now = () => new Date(),
}) {
  let tail = Promise.resolve();
  const serial = (fn) => {
    const p = tail.then(fn);
    tail = p.catch(() => {});
    return p;
  };
  const guard = async (fn) => {
    try {
      if (!junctura)
        throw new PrescriptionError(503, "prescriptions_not_configured");
      return await fn();
    } catch (e) {
      if (
        e instanceof PrescriptionError ||
        e instanceof ExaminationError ||
        e instanceof AdmissionError ||
        isCoreError(e)
      )
        throw e;
      throw new PrescriptionError(503, "prescriptions_unavailable");
    }
  };
  function checked(row) {
    const d = row?.data;
    if (
      !uuid.test(row?.id ?? "") ||
      d?.kind !== "hospital-prescription/v1" ||
      !uuid.test(d.patientSubject ?? "") ||
      !uuid.test(d.requestId ?? "") ||
      d.prescriptionCode !== prescriptionCode(d.requestId) ||
      (!d.fhir && !text(d.patientName, 160)) ||
      !text(d.createdBy?.subject, 160) ||
      !text(d.createdBy?.displayName, 160) ||
      !Number.isFinite(Date.parse(d.issuedAt)) ||
      !Number.isFinite(Date.parse(d.expiresAt)) ||
      d.dispensed !== false
    )
      throw new PrescriptionError(502, "invalid_prescription_record");
    try {
      const fhir = d.fhir && readBundle({
        ...d.fhir,
        entry: d.fhir.entry.map(entry => entry.resource.resourceType === "MedicationRequest"
          ? { ...entry, resource: storedMedication(entry.resource) }
          : entry),
      }, "prescription-verify");
      validatePrescription(
        Object.fromEntries(
          [
            "admissionId",
            "noteId",
            "items",
            "validDays",
            "requestId",
            "reviewConfirmed",
            "overrideReason",
          ].map((k) => [k, d[k]]),
        ),
        [...catalog, ...d.items],
        true,
      );
      return fhir ? { ...row, data: { ...d, fhir } } : row;
    } catch {
      throw new PrescriptionError(502, "invalid_prescription_record");
    }
  }
  async function dispenseRecords(query) {
    const page = await (await junctura.request(`/v2/data/${DISPENSES}?${query}`)).json();
    if (!Array.isArray(page.items)) throw new PrescriptionError(502, "invalid_dispense_record");
    return page.items.map(readStoredDispense);
  }
  const requestRefs = dispense => dispense.authorizingPrescription.map(item => item.reference);
  async function records(withDispenses = false) {
    const result = await (
      await junctura.request(`/v2/data/${COLLECTION}?limit=100`)
    ).json();
    if (!Array.isArray(result.items))
      throw new PrescriptionError(502, "invalid_prescription_record");
    const byId = new Map();
    for (const row of result.items.map(checked)) {
      const old = byId.get(row.data.requestId);
      if (
        old &&
        (!same(old.data, row.data) ||
          old.data.createdBy.subject !== row.data.createdBy.subject ||
          old.data.patientSubject !== row.data.patientSubject)
      )
        throw new PrescriptionError(502, "invalid_prescription_record");
      if (!old) byId.set(row.data.requestId, row);
    }
    const rows = [...byId.values()];
    if (withDispenses && rows.some(row => row.data.fhir)) {
      const dispenses = new Set();
      let cursor;
      const seen = new Set();
      do {
        const query = new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) });
        const page = await (await junctura.request(`/v2/data/${DISPENSES}?${query}`)).json();
        if (!Array.isArray(page.items) || (page.nextCursor && (typeof page.nextCursor !== "string" || seen.has(page.nextCursor))))
          throw new PrescriptionError(502, "invalid_dispense_record");
        page.items.map(readStoredDispense).flatMap(requestRefs).forEach(reference => dispenses.add(reference));
        cursor = page.nextCursor;
        seen.add(cursor);
      } while (cursor);
      for (const row of rows) {
        row.dispensed = row.data.fhir && entriesFor(row.data.fhir, "MedicationRequest").every(item =>
          dispenses.has(ref("MedicationRequest", item.id).reference));
      }
    }
    return { rows, atCapacity: result.items.length >= 100 };
  }
  const view = (row) => {
    const d = row.data;
    const patient = d.fhir && entriesFor(d.fhir, "Patient")[0];
    return {
      id: row.id,
      requestId: d.requestId,
      admissionId: d.admissionId,
      noteId: d.noteId,
      patientSubject: d.patientSubject,
      patientName: patient?.name[0]?.text ?? d.patientName,
      birthYear: patient ? Number(patient.birthDate.slice(0, 4)) : d.birthYear,
      sex: d.sex,
      prescriptionCode: d.prescriptionCode,
      issuedAt: d.issuedAt,
      expiresAt: d.expiresAt,
      items: d.items,
      createdBy: d.createdBy,
      dispensed: row.dispensed ?? d.dispensed,
      ...(d.fhir ? { medicationRequestId: d.prescriptionCode, hospitalId } : {}),
      expired: Date.parse(d.expiresAt) <= now().getTime(),
    };
  };
  async function encounter(admissionId, noteId) {
    const result = await examinations.open({ admissionId });
    if (!result.notes.some((note) => note.id === noteId))
      throw new PrescriptionError(409, "examination_note_required");
    return result.admission;
  }
  async function assess(input, signal) {
    const admission = await encounter(input.admissionId, input.noteId);
    const value = await lookupAllergies(admission.patientSubject, signal);
    const allergy = value.summary;
    const conflicts = findAllergyConflicts(input.items, allergy.allergies);
    if (value.bundle && admission.fhirPatientId &&
        entriesFor(value.bundle, "Patient")[0].id !== admission.fhirPatientId)
      throw new PrescriptionError(502, "invalid_summary");
    const age = now().getTime() - Date.parse(allergy.updatedAt);
    if (age < -300000) throw new PrescriptionError(502, "invalid_summary");
    const stale = age > 365 * 86400000;
    return {
      admission,
      check: {
        patientSubject: admission.patientSubject,
        source: admission.fromFacility,
        executionId: value.executionId,
        checkedAt: value.receivedAt,
        allergy,
        conflicts,
        stale,
        reviewRequired:
          conflicts.length > 0 ||
          allergy.allergyState === "not-recorded" ||
          stale,
      },
    };
  }
  return {
    catalog: () => catalog,
    list: () =>
      guard(async () => {
        const result = await records(true);
        return {
          items: result.rows
            .sort((a, b) => b.data.issuedAt.localeCompare(a.data.issuedAt))
            .map(view),
          atCapacity: result.atCapacity,
        };
      }),
    open: (body) =>
      guard(async () => {
        if (!exact(body, ["admissionId"]) || !uuid.test(body.admissionId ?? ""))
          throw new PrescriptionError(400, "invalid_prescription");
        const examination = await examinations.open(body);
        const result = await records(true);
        const own = result.rows.filter(
          (row) => row.data.admissionId === body.admissionId,
        );
        if (
          own.some(
            (row) =>
              row.data.patientSubject !== examination.admission.patientSubject,
          )
        )
          throw new PrescriptionError(502, "invalid_prescription_record");
        return {
          ...examination,
          prescriptions: own.map(view),
          catalog,
          atCapacity: result.atCapacity,
        };
      }),
    check: (body, signal) =>
      guard(async () => {
        const input = validatePrescription(body, catalog);
        return (await assess(input, signal)).check;
      }),
    issue: (body, actor, signal) =>
      serial(() =>
        guard(async () => {
          const input = validatePrescription(body, catalog, true);
          const admission = await encounter(input.admissionId, input.noteId);
          const result = await records();
          const prior = result.rows.find(
            (row) => row.data.requestId === input.requestId,
          );
          if (prior) {
            if (
              !same(prior.data, input) ||
              prior.data.createdBy.subject !== actor.subject ||
              prior.data.patientSubject !== admission.patientSubject
            )
              throw new PrescriptionError(409, "prescription_request_conflict");
            return { prescription: view(prior), created: false };
          }
          if (result.atCapacity)
            throw new PrescriptionError(409, "prescription_capacity_reached");
          const { check } = await assess(input, signal);
          if (check.reviewRequired && input.overrideReason.length < 10)
            throw new PrescriptionError(409, "allergy_review_required", check);
          signal?.throwIfAborted();
          const issuedAt = now().toISOString(),
            expiresAt = new Date(
              Date.parse(issuedAt) + input.validDays * 86400000,
            ).toISOString();
          const data = {
            kind: "hospital-prescription/v1",
            ...input,
            patientSubject: admission.patientSubject,
            patientName: admission.patientName,
            birthYear: admission.birthYear,
            sex: admission.sex,
            prescriptionCode: prescriptionCode(input.requestId),
            issuedAt,
            expiresAt,
            dispensed: false,
            createdBy: {
              subject: actor.subject,
              displayName: actor.displayName,
            },
            allergyReview: {
              executionId: check.executionId,
              updatedAt: check.allergy.updatedAt,
              state: check.allergy.allergyState,
              checkedAt: check.checkedAt,
              conflicts: check.conflicts,
              stale: check.stale,
            },
          };
          if (hospitalId) {
            if (!admission.birthYear) throw new PrescriptionError(400, "prescription_birth_year_required");
            const patient = buildPatient({
              id: admission.fhirPatientId ?? admission.patientSubject,
              name: [{ text: admission.patientName }], birthDate: String(admission.birthYear),
            }, "prescription-verify");
            const requests = input.items.map((item, index) => buildMedicationRequest({
              id: index ? `${data.prescriptionCode}-${index + 1}` : data.prescriptionCode,
              status: "active", intent: "order", subject: ref("Patient", patient.id),
              requester: ref("Organization", hospitalId),
              medicationCodeableConcept: { text: item.name },
              dosageInstruction: [{ text: `${item.instructions} (số lượng: ${item.quantity})` }],
              dispenseRequest: { validityPeriod: { start: issuedAt, end: expiresAt } },
            }));
            data.fhir = buildBundle([patient, ...requests], "prescription-verify");
            delete data.patientName;
            delete data.birthYear;
          }
          let row;
          try {
            row = checked(await junctura.createRecord(COLLECTION, data, input.requestId));
          } catch (error) {
            if (isCoreError(error) && error.status < 500) throw error;
            row = (await records()).rows.find(
              (item) => item.data.requestId === input.requestId,
            );
            if (!row) throw new PrescriptionError(503, "prescription_pending");
            if (
              !same(row.data, input) ||
              row.data.createdBy.subject !== actor.subject
            )
              throw new PrescriptionError(409, "prescription_request_conflict");
          }
          return { prescription: view(row), created: true };
        }),
      ),
    verifyFhir: (subject, { medicationRequestId, hospitalId: requestedHospital }) => guard(async () => {
      const missing = () => new PrescriptionError(404, "prescription_not_found");
      if (requestedHospital !== hospitalId || !hospitalId) throw missing();
      const { rows } = await records();
      const row = rows.find(({ data }) => data.patientSubject === subject && data.fhir &&
        entriesFor(data.fhir, "MedicationRequest").some(request => request.id === medicationRequestId));
      if (!row) throw missing();
      const bundle = row.data.fhir;
      if (medicationRequestId === row.data.prescriptionCode) return bundle;
      return buildBundle([
        ...entriesFor(bundle, "Patient"),
        ...entriesFor(bundle, "MedicationRequest").filter(request => request.id === medicationRequestId),
      ], "prescription-verify");
    }),
    dispense: (subject, input) => serial(() => guard(async () => {
      let resource;
      try { resource = readMedicationDispense(input); }
      catch { throw new PrescriptionError(400, "invalid_dispense"); }
      if (resource.status !== "completed") throw new PrescriptionError(400, "invalid_dispense");
      const references = requestRefs(resource);
      const { rows } = await records();
      const requests = rows.filter(row => row.data.patientSubject === subject && row.data.fhir)
        .flatMap(row => entriesFor(row.data.fhir, "MedicationRequest"));
      if (!references.length || !references.every(reference => requests.some(request =>
        reference === ref("MedicationRequest", request.id).reference &&
        (!resource.subject || resource.subject.reference === request.subject.reference) &&
        resource.medicationCodeableConcept.text === request.medicationCodeableConcept.text)))
        throw new PrescriptionError(404, "prescription_not_found");
      const prior = await dispenseRecords(new URLSearchParams({ limit: "2", "where[id]": `eq:${JSON.stringify(resource.id)}` }));
      if (prior.length) {
        if (isDeepStrictEqual(prior[0], resource)) return { accepted: true };
        throw new PrescriptionError(409, "dispense_id_conflict");
      }
      await writeFhir(junctura, DISPENSES, "medicationdispense.prescription-dispensed", resource,
        createHash("sha256").update(resource.id).digest("hex"));
      return { accepted: true };
    })),
    verify: (patientSubject, code) =>
      guard(async () => {
        const result = await records();
        if (result.atCapacity)
          throw new PrescriptionError(503, "verification_capacity_reached");
        const row = result.rows.find(
          (row) =>
            row.data.patientSubject === patientSubject &&
            row.data.prescriptionCode === code,
        );
        const epoch = "1970-01-01T00:00:00.000Z";
        if (!row)
          return {
            valid: false,
            issuedAt: epoch,
            expiresAt: epoch,
            items: [],
            dispensed: false,
          };
        const d = row.data,
          valid =
            Date.parse(d.issuedAt) <= now().getTime() &&
            Date.parse(d.expiresAt) > now().getTime();
        return {
          valid,
          issuedAt: d.issuedAt,
          expiresAt: d.expiresAt,
          items: valid ? d.items : [],
          dispensed: d.dispensed,
        };
      }),
  };
}
