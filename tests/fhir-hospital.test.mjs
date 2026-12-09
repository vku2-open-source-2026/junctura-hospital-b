// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getContract, validateValue } from "@junctura/health-contracts";
import { buildMedicationDispense, validateResource } from "@junctura/health-contracts/fhir";
import { admissionKey, createAdmissions, WORKFLOW_KEY } from "../server/admissions.mjs";
import { createIntake } from "../server/intake.mjs";
import { COLLECTION as PRESCRIPTIONS, createPrescriptions, loadPrescriptionCatalog } from "../server/prescriptions.mjs";
import { HOSPITAL_A, HOSPITAL_B, entriesFor, ref, writeFhir } from "../server/fhir.mjs";

const example = slug => JSON.parse(readFileSync(new URL(
  `../node_modules/@junctura/health-contracts/examples/${slug}.json`, import.meta.url)));
const subject = "22222222-2222-4222-8222-222222222222";
const appId = "11111111-1111-4111-8111-111111111111";
const peerAppId = "33333333-3333-4333-8333-333333333333";
// Hospital A names a transfer this way (junctura-hospital server/intake.mjs).
const transferIdOf = (rootId, patientSubject = subject) => admissionKey(peerAppId, patientSubject, `transfer:${rootId}`);
const time = "2026-12-09T09:00:00.000Z";
const now = () => new Date(time);
const actor = { subject: "doctor", displayName: "Bác sĩ giả lập" };
const { input: { referralId }, output: bundle } = example("referral-summary");
entriesFor(bundle, "ServiceRequest")[0].performer = [ref("Organization", HOSPITAL_B)];
const allergies = example("allergy-list").output;
const lookupInput = { patientSubject: subject, referralId };

function coreFixture() {
  const collections = new Map(), flows = new Map(), completions = [], keys = new Set();
  const response = (body, etag) => Response.json(body, etag ? { headers: { etag } } : undefined);
  const collection = name => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };
  const source = entriesFor(bundle, "ServiceRequest")[0];
  const open = (id, unit, stepKey, request = source) => {
    flows.set(id, { id, status: "running", definitionId: "referral-definition",
      input: { serviceRequest: request, ma_ho_so: request.id, ma_benh_nhan: request.subject.reference.slice("Patient/".length), patientSubject: subject, donViNhan: unit },
      variables: { donViNhan: unit }, stepKey });
  };
  open("referral", HOSPITAL_B, "tiep-nhan-b");
  const sdk = {
    workflowDefinitions: async () => ({ items: [{ id: "queue-definition", key: WORKFLOW_KEY }] }),
    startWorkflow: async (definitionId, input, id) => {
      const flow = { id, definitionId, input, status: "running", stepKey: "waiting", variables: {} };
      flows.set(id, flow);
      return flow;
    },
    createRecord: async (name, data) => {
      const row = { id: randomUUID(), data: structuredClone(data), created_at: time, version: 1 };
      collection(name).set(row.id, row);
      return row;
    },
    request: async (path, options = {}) => {
      const url = new URL(path, "https://core.test");
      if (url.pathname === "/v1/workflows/tasks") {
        const isReferrals = url.searchParams.get("definitionKey") === "junctura_chuyen_tuyen";
        return response({ items: [...flows.values()]
          .filter(flow => flow.status === "running" && (flow.definitionId === "referral-definition") === isReferrals)
          .map(flow => ({ executionId: flow.id, taskId: flow.id + flow.stepKey, stepKey: flow.stepKey })) });
      }
      const [, , api, name, id] = url.pathname.split("/");
      if (api === "workflows" && name === "executions") {
        const flow = flows.get(id);
        // Like Core: an execution is { id, definitionId, status, input }; completion variables stay inside.
        const view = () => ({ id: flow.id, definitionId: flow.definitionId, status: flow.status, input: flow.input, dueAt: null });
        if (!options.method) return response(view());
        if (keys.has(options.idempotencyKey)) return response(view());
        keys.add(options.idempotencyKey);
        const data = options.json;
        // Core accepts only taskId/variables/records/output on completion.
        assert.ok(Object.keys(data).every(key => ["taskId", "variables", "records", "output"].includes(key)));
        assert.equal(data.taskId, flow.id + flow.stepKey);
        const { decision } = data.variables ?? {};
        completions.push({ id, taskId: data.taskId, ...data.variables });
        Object.assign(flow.variables, data.variables);
        if (flow.stepKey === "waiting" || decision === "tra-lai") flow.status = "completed";
        else if (decision === "nhan") flow.stepKey = "kham-va-chi-dinh";
        else if (decision === "chuyen-vien") flow.stepKey = "chuyen-vien-b";
        else {
          assert.equal(flow.stepKey, "chuyen-vien-b");
          flow.stepKey = "tiep-nhan-a";
        }
        return response(view());
      }
      assert.equal(api, "data");
      const rows = collection(name);
      if (!id) {
        const filters = [...url.searchParams].filter(([key]) => key.startsWith("where["));
        return response({ items: [...rows.values()].filter(({ data }) =>
          filters.every(([key, value]) => value === `eq:${JSON.stringify(data[key.slice(6, -1)])}`)) });
      }
      const row = rows.get(id);
      if (options.method === "PATCH") {
        assert.equal(options.ifMatch, `"${row.version}"`);
        row.data = structuredClone(options.json.data);
        row.version++;
      }
      return response(row, `"${row.version}"`);
    },
  };
  return { sdk, collection, flows, completions, open };
}

function intakeFixture(core = coreFixture()) {
  const lookupReferral = async () => ({ ...lookupInput, receivedAt: time, bundle, allergies,
    referral: { fromFacility: "tram-y-te-y", toFacility: HOSPITAL_B, urgency: "urgent" } });
  const intake = createIntake({ junctura: core.sdk, appId, lookupReferral, now });
  const admissions = createAdmissions({ junctura: core.sdk, appId, facility: "Bệnh viện B", lookupReferral, intake });
  return { ...core, intake, admissions };
}

test("nhận phiếu vào lượt khám FHIR, hoàn tất đúng task và giữ API gọi khám", async () => {
  const f = intakeFixture();
  const input = { ...lookupInput, patientName: "Người bệnh giả lập", birthYear: 1968, sex: "male", identityConfirmed: true };
  const { admission } = await f.admissions.admit(input, actor);
  assert.equal(admission.patientName, input.patientName);
  assert.equal(admission.status, "waiting");
  assert.equal(f.flows.get("referral").stepKey, "kham-va-chi-dinh");
  assert.equal(f.completions[0].decision, "nhan");
  assert.equal((await f.admissions.admit(input, actor)).created, false);
  const [record] = f.collection("hospital_b_admissions_v1").values();
  assert.deepEqual(validateResource("patient.minimal", record.data.fhir.patient), []);
  assert.deepEqual(validateResource("encounter.referral-summary", record.data.fhir.encounter), []);
  assert.equal((await f.admissions.call(admission.id)).admission.status, "called");
  assert.equal((await f.admissions.complete(admission.id, actor)).admission.status, "done");
  assert.equal(record.data.fhir.encounter.status, "finished");
});

test("Bình chỉ được nhận sau khi đối chiếu và xác nhận được ghi vào quy trình", async () => {
  const { output: transfer } = example("transfer-summary");
  const transferId = transferIdOf("CT-BINH-CHUYEN-TUYEN");
  const core = coreFixture();
  const request = entriesFor(transfer, "ServiceRequest")[0];
  // Hospital A's transfer-summary carries the transfer under the id it issued.
  request.id = transferId;
  const root = { ...request, id: "CT-BINH-CHUYEN-TUYEN", performer: [ref("Organization", HOSPITAL_A)] };
  delete root.basedOn;
  core.open("binh", HOSPITAL_A, "tiep-nhan-b", root);
  const clinicAllergies = structuredClone(allergies);
  const [patient] = entriesFor(transfer, "Patient");
  for (const resource of clinicAllergies.entry.map(entry => entry.resource)) {
    if (resource.resourceType === "Patient") resource.id = patient.id;
    else resource.patient = ref("Patient", patient.id);
  }
  const lookupReferral = async input => ({
    ...input, receivedAt: time, bundle: transfer, allergies: clinicAllergies,
    referral: { fromFacility: HOSPITAL_A, toFacility: HOSPITAL_B, urgency: "routine" },
  });
  const intake = createIntake({ junctura: core.sdk, appId, peerAppId, lookupReferral, now });
  const admissions = createAdmissions({ junctura: core.sdk, appId, facility: "Bệnh viện B", lookupReferral, intake });
  const input = { patientSubject: subject, referralId: transferId, patientName: "Bình", birthYear: null, sex: "unknown", identityConfirmed: true };
  assert.equal((await intake.transferContext(input)).rootId, root.id);
  await assert.rejects(admissions.admit(input, actor), { code: "transfer_review_required" });
  assert.equal(core.completions.length, 0);
  assert.equal(core.collection("hospital_b_admissions_v1").size, 0);
  assert.equal((await admissions.admit({ ...input, transferReviewed: true }, actor)).created, true);
  assert.deepEqual(core.completions[0], {
    id: "binh", taskId: "binhtiep-nhan-b", decision: "nhan", reviewedTransferId: request.id,
  });
  assert.deepEqual(await intake.transferContext(input), { rootId: root.id, rootRequest: root, alreadyAccepted: true });
});

test("phiếu chuyển viện từ A khớp đúng transferId khi Core không trả variables", async () => {
  const { output: transfer } = example("transfer-summary");
  const transferId = transferIdOf("CT-BINH-CHUYEN-TUYEN");
  const core = coreFixture();
  core.flows.clear();
  const root = { ...entriesFor(transfer, "ServiceRequest")[0], id: "CT-BINH-CHUYEN-TUYEN", performer: [ref("Organization", HOSPITAL_A)] };
  delete root.basedOn;
  // As on Core: the clinic input still names hospital A; A's completion variables are not readable.
  core.open("binh", HOSPITAL_A, "tiep-nhan-b", root);
  core.flows.get("binh").variables = { donViNhan: HOSPITAL_B, transferId };
  // Older cases of the same patient still wait here (the demo reuses one patient): they must not be picked.
  core.open("binh-cu", HOSPITAL_A, "tiep-nhan-b", { ...root, id: "CT-BINH-LAN-TRUOC" });
  core.open("binh-cu-2", HOSPITAL_A, "tiep-nhan-b", { ...root, id: "CT-BINH-LAN-TRUOC-2" });
  const intake = createIntake({ junctura: core.sdk, appId, peerAppId, lookupReferral: async () => assert.fail("not called"), now });
  const context = await intake.transferContext({ patientSubject: subject, referralId: transferId });
  assert.deepEqual(context, { rootId: root.id, rootRequest: root });
  // The clinic's own code is not this hospital's referral: it stays a direct lookup, refused later as wrong_destination.
  assert.equal(await intake.transferContext({ patientSubject: subject, referralId: root.id }), undefined);
  // Another patient never reaches this case.
  assert.equal(await intake.transferContext({ patientSubject: randomUUID(), referralId: transferId }), undefined);
  // The older case answers only to its own transferId.
  assert.deepEqual(await intake.transferContext({ patientSubject: subject, referralId: transferIdOf("CT-BINH-LAN-TRUOC") }),
    { rootId: "CT-BINH-LAN-TRUOC", rootRequest: { ...root, id: "CT-BINH-LAN-TRUOC" } });
  // An id hospital A never issued for a waiting case is no transfer.
  assert.equal(await intake.transferContext({ patientSubject: subject, referralId: transferIdOf("CT-KHAC") }), undefined);
  // Without hospital A's app id no transfer can be recognised.
  const blind = createIntake({ junctura: core.sdk, appId, lookupReferral: async () => assert.fail("not called"), now });
  assert.equal(await blind.transferContext({ patientSubject: subject, referralId: transferId }), undefined);
});

test("trả lại cần lý do và chỉ tác động bước nhận của Bệnh viện B", async () => {
  const f = intakeFixture();
  f.open("other-unit", HOSPITAL_A, "tiep-nhan-a");
  const input = { ...lookupInput, decision: "tra-lai" };
  await assert.rejects(f.intake.decide({ ...input, reason: " " }), { status: 400 });
  assert.equal(f.completions.length, 0);
  await f.intake.decide({ ...input, reason: "Cần bổ sung hồ sơ" });
  assert.deepEqual(f.completions[0], { id: "referral", taskId: "referraltiep-nhan-b", decision: "tra-lai", reason: "Cần bổ sung hồ sơ" });
});

test("chuyển viện trên cùng execution, xuất transfer-summary và chặn xem sai chủ thể", async () => {
  const f = intakeFixture();
  const input = { ...lookupInput, decision: "chuyen-vien", destination: HOSPITAL_A, reason: "qua-tai" };
  await assert.rejects(f.intake.decide({ ...input, destination: HOSPITAL_B }), { status: 400 });
  const { transferId } = await f.intake.decide(input);
  assert.deepEqual(f.completions.map(item => [item.id, item.decision]), [["referral", "chuyen-vien"], ["referral", "qua-tai"]]);
  assert.deepEqual(f.completions[1], { id: "referral", taskId: "referralchuyen-vien-b", decision: "qua-tai", donViNhan: HOSPITAL_A, transferId });
  assert.equal(f.flows.get("referral").stepKey, "tiep-nhan-a");
  const summary = await f.intake.summary(subject, transferId);
  assert.deepEqual(validateValue(getContract("transfer-summary").outputSchema, summary), []);
  const [request] = entriesFor(summary, "ServiceRequest");
  assert.deepEqual(request.basedOn, [ref("ServiceRequest", referralId)]);
  assert.deepEqual(request.performer, [ref("Organization", HOSPITAL_A)]);
  const [encounter] = entriesFor(summary, "Encounter");
  assert.equal(encounter.status, "finished");
  assert.equal(encounter.hospitalization.dischargeDisposition.coding[0].code, "other-hcf");
  assert.deepEqual(entriesFor(summary, "AllergyIntolerance"), entriesFor(allergies, "AllergyIntolerance"));
  await assert.rejects(f.intake.summary(randomUUID(), transferId), { status: 404 });
  assert.deepEqual(await f.intake.decide(input), { decision: "chuyen-vien", transferId });
  assert.equal(f.completions.length, 2);
});

test("kê và xác minh đúng đơn theo tên thuốc, tiếp nhận MedicationDispense và chặn ghi ngoài profile", async () => {
  const f = coreFixture();
  const admissionId = randomUUID(), noteId = randomUUID();
  const catalog = loadPrescriptionCatalog();
  const [allergy] = entriesFor(allergies, "AllergyIntolerance");
  let recorded = true;
  const service = createPrescriptions({
    junctura: f.sdk, now, catalog, hospitalId: HOSPITAL_B,
    examinations: { open: async () => ({ admission: { patientSubject: subject, patientName: "Người bệnh giả lập",
      fhirPatientId: "P0001", birthYear: 1968, sex: "male" }, notes: [{ id: noteId }] }) },
    lookupAllergies: async () => ({ receivedAt: time, executionId: randomUUID(),
      summary: { allergyState: recorded ? "recorded" : "none-known", updatedAt: time,
        allergies: recorded ? [{ substance: allergy.code.text, severity: "severe" }] : [] } }),
  });
  const item = catalog.find(drug => drug.name === "Amoxicillin");
  const input = {
    admissionId, noteId, requestId: randomUUID(), reviewConfirmed: true, overrideReason: "", validDays: 5,
    items: [{ name: item.name, strength: item.strength, quantity: 2, instructions: "Nội dung kiểm thử" }],
  };
  await assert.rejects(service.issue(input, actor), error => {
    assert.equal(error.code, "allergy_review_required");
    assert.deepEqual(error.check.conflicts, [{ medicine: item.name, allergen: allergy.code.text, severity: "severe" }]);
    return true;
  });
  assert.equal(f.collection(PRESCRIPTIONS).size, 0);
  recorded = false;
  const { prescription } = await service.issue(input, actor);
  const lookup = { medicationRequestId: prescription.medicationRequestId, hospitalId: HOSPITAL_B };
  const summary = await service.verifyFhir(subject, lookup);
  assert.deepEqual(validateValue(getContract("prescription-verify").outputSchema, summary), []);
  const [medication] = entriesFor(summary, "MedicationRequest");
  assert.equal(medication.id, lookup.medicationRequestId);
  assert.deepEqual(medication.medicationCodeableConcept, { text: item.name });
  assert.equal(entriesFor(summary, "Patient")[0].birthDate, "1968");
  const [stored] = f.collection(PRESCRIPTIONS).values();
  entriesFor(stored.data.fhir, "MedicationRequest")[0].medicationCodeableConcept.coding = [
    { system: "urn:legacy", code: "legacy" },
  ];
  assert.deepEqual(await service.verifyFhir(subject, lookup), summary);
  await assert.rejects(service.verifyFhir(subject, { ...lookup, hospitalId: HOSPITAL_A }), { status: 404, code: "prescription_not_found" });
  await assert.rejects(service.verifyFhir(subject, { ...lookup, medicationRequestId: "absent" }), { status: 404, code: "prescription_not_found" });
  await assert.rejects(service.verifyFhir(randomUUID(), lookup), { status: 404 });
  const dispense = buildMedicationDispense({
    id: "dispense-test", status: "completed", subject: medication.subject,
    authorizingPrescription: [ref("MedicationRequest", medication.id)],
    medicationCodeableConcept: medication.medicationCodeableConcept,
  });
  for (const invalid of [{ ...dispense, status: 100 }, { ...dispense, extension: [] },
    { ...dispense, location: ref("Location", "out-of-profile") }]) {
    await assert.rejects(service.dispense(subject, invalid), { status: 400 });
    await assert.rejects(writeFhir(f.sdk, "hospital_b_fhir_dispenses", "medicationdispense.prescription-dispensed", invalid, "invalid"), TypeError);
  }
  await assert.rejects(service.dispense(subject, {
    ...dispense, medicationCodeableConcept: { text: "Aspirin" },
  }), { status: 404, code: "prescription_not_found" });
  assert.equal(f.collection("hospital_b_fhir_dispenses").size, 0);
  assert.deepEqual(await service.dispense(subject, dispense), { accepted: true });
  assert.deepEqual(await service.dispense(subject, dispense), { accepted: true });
  assert.equal(f.collection("hospital_b_fhir_dispenses").size, 1);
  assert.equal((await service.list()).items[0].dispensed, true);
});

test("QR đơn giải mã đúng hai ID và có mã sửa lỗi hợp lệ", async () => {
  const { qrPath } = await import("../web/src/qr.ts");
  const payload = "DT-0000000000000000000000000|benh-vien-b";
  const dark = new Set([...qrPath(payload).matchAll(/M(\d+,\d+)h1v1h-1z/g)].map(match => match[1]));
  const reserved = (x, y) => x === 6 || y === 6 || (x <= 8 && y <= 8) ||
    (x >= 21 && y <= 8) || (x <= 8 && y >= 21) ||
    (x >= 20 && x <= 24 && y >= 20 && y <= 24);
  const columns = Array.from({ length: 14 }, (_, i) => 28 - i * 2 - (i >= 11 ? 1 : 0));
  const bits = [];
  for (const [index, right] of columns.entries()) {
    for (let offset = 0; offset < 29; offset++) {
      const y = index % 2 === 0 ? 28 - offset : offset;
      for (const x of [right, right - 1]) {
        if (!reserved(x, y)) bits.push(Number(dark.has(`${x},${y}`) !== ((x + y) % 2 === 0)));
      }
    }
  }
  const read = (start, size) => bits.slice(start, start + size).reduce((value, bit) => value * 2 + bit, 0);
  assert.equal(bits.length, 567);
  assert.equal(read(0, 4), 4);
  const length = read(4, 8);
  const decoded = Buffer.from(Array.from({ length }, (_, i) => read(12 + 8 * i, 8))).toString();
  assert.equal(decoded, payload);

  const power = [1];
  for (let i = 1; i < 255; i++) {
    const value = power.at(-1) * 2;
    power.push(value < 256 ? value : value ^ 0x11d);
  }
  const words = Array.from({ length: 70 }, (_, i) => read(i * 8, 8));
  for (let root = 0; root < 15; root++) {
    let syndrome = 0;
    for (const word of words) {
      syndrome = word ^ (syndrome ? power[(power.indexOf(syndrome) + root) % 255] : 0);
    }
    assert.equal(syndrome, 0);
  }
});
