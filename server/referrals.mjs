// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { buildManifest, getContract, validateValue } from "@junctura/health-contracts";
import { readBundle, readServiceRequest } from "@junctura/health-contracts/fhir";
import { HOSPITAL_A, HOSPITAL_B, entriesFor, patientRef, ref, resources } from "./fhir.mjs";
import { isCoreError } from "./core.mjs";

const contract = getContract("referral-summary");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : value && typeof value === "object"
  ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}` : JSON.stringify(value);
export class ReferralError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
export function validateLookup(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).sort().join(",") !== "patientSubject,referralId" ||
      typeof body.patientSubject !== "string" || typeof body.referralId !== "string") throw new ReferralError(400, "invalid_lookup");
  const patientSubject = body.patientSubject.trim().toLowerCase();
  const referralId = body.referralId.trim();
  if (!uuid.test(patientSubject) || /[\u0000-\u001f\u007f]/u.test(referralId) || !referralId.isWellFormed() ||
      validateValue(contract.inputSchema, { referralId }).length) throw new ReferralError(400, "invalid_lookup");
  return { patientSubject, referralId };
}
function readReferral(bundle, id) {
  const request = entriesFor(bundle, "ServiceRequest").find(item => item.id === id);
  const [patient] = entriesFor(bundle, "Patient");
  if (!request || !patient || resources(bundle).some(item =>
    item.resourceType !== "Patient" && patientRef(item) !== ref("Patient", patient.id).reference)) {
    throw new ReferralError(502, "invalid_referral_output");
  }
  return { patient, request };
}

const organization = reference => reference?.reference?.replace(/^Organization\//, "") ?? "";
const reasonText = request => request.reasonCode?.map(item => item.text).filter(Boolean).join(", ") ?? "";

export function createReferralLookup({ junctura, providerAppId, transferProviderAppId, transferContext,
  localTransfer, lookupAllergies, now = () => new Date() }) {
  async function fetchBundle(slug, provider, patientSubject, input, signal) {
    if (!junctura || !uuid.test(provider ?? "")) throw new ReferralError(503, "referrals_not_configured");
    const capability = getContract(slug);
    const manifest = buildManifest(capability, provider);
    const digest = `sha256:${createHash("sha256").update(canonical(manifest)).digest("hex")}`;
    let cursor, selected;
    const cursors = new Set();
    for (let page = 0; page < 20; page++) {
      signal?.throwIfAborted();
      const listing = await junctura.discover({ limit: 10, ...(cursor ? { cursor } : {}) });
      if (!Array.isArray(listing.items)) throw new ReferralError(502, "invalid_core_response");
      selected = listing.items.find(item => item.state === "published" && item.capabilityId === manifest.capabilityId &&
        item.providerAppId === provider && item.version === capability.version && item.digest === digest);
      if (selected) break;
      if (!listing.nextCursor) break;
      if (typeof listing.nextCursor !== "string" || cursors.has(listing.nextCursor)) throw new ReferralError(502, "invalid_core_response");
      cursor = listing.nextCursor; cursors.add(cursor);
    }
    if (!selected) throw new ReferralError(403, "referral_capability_unavailable");
    signal?.throwIfAborted();
    // A read-only lookup: when the provider's first answer after an idle spell
    // misses Core's deadline (outcome_unknown), ask once more.
    let execution, result;
    for (let attempt = 0; attempt < 2; attempt++) {
      signal?.throwIfAborted();
      execution = await junctura.execute({ kind: "capability", capability: {
        capabilityId: selected.capabilityId, version: selected.version, manifestDigest: selected.digest,
      } }, input, undefined, { purpose: slug === "transfer-summary" ? "transfer_intake" : "referral_intake", dataSubject: patientSubject });
      if (!uuid.test(execution.executionId ?? "")) throw new ReferralError(502, "invalid_core_response");
      result = await junctura.waitForExecution(execution.executionId, { timeoutMs: 20000, intervalMs: 500, signal });
      if (result.state !== "outcome_unknown") break;
    }
    if (result.state !== "succeeded") {
      if (result.error === "subject_consent_required") throw new ReferralError(403, "subject_consent_required");
      if (result.state === "timed_out") throw new ReferralError(504, "referral_timeout");
      if (result.state === "auth_required") throw new ReferralError(503, "core_unavailable");
      throw new ReferralError(502, "referral_provider_failed");
    }
    try { return { bundle: readBundle(result.output, slug), executionId: execution.executionId }; }
    catch { throw new ReferralError(502, "invalid_referral_output"); }
  }

  async function history(request, patient, { rootId, rootRequest }, subject, signal) {
    const chain = [];
    const seen = new Set();
    let current = request;
    while (true) {
      if (seen.has(current.id) || seen.size >= 20) throw new ReferralError(502, "invalid_referral_output");
      seen.add(current.id);
      const from = organization(current.requester);
      const to = organization(current.performer?.[0]);
      chain.unshift({ id: current.id, from, to, reason: reasonText(current) });
      if (!current.basedOn?.length) {
        // The waiting case was picked by patient; only a chain that ends at its own referral proves it is this transfer.
        if (current.id !== rootId) throw new ReferralError(404, "referral_not_found");
        return chain;
      }
      const parent = current.basedOn[0].reference?.match(/^ServiceRequest\/([A-Za-z0-9.-]{1,64})$/)?.[1];
      if (!parent || current.basedOn.length !== 1 || seen.has(parent)) throw new ReferralError(502, "invalid_referral_output");
      if (parent === rootId && rootRequest) {
        try { current = readServiceRequest(rootRequest); }
        catch { throw new ReferralError(502, "invalid_referral_output"); }
        if (current.id !== parent || patientRef(current) !== ref("Patient", patient.id).reference ||
          !current.performer?.some(item => organization(item) === from)) {
          throw new ReferralError(502, "invalid_referral_output");
        }
        continue;
      }
      const previous = parent === rootId
        ? (await fetchBundle("referral-summary", providerAppId, subject, { referralId: parent }, signal)).bundle
        : from === HOSPITAL_A
          ? await localTransfer(subject, parent)
          : (await fetchBundle("transfer-summary", transferProviderAppId, subject, { transferId: parent }, signal)).bundle;
      const source = readReferral(previous, parent);
      if (source.patient.id !== patient.id || !source.request.performer?.some(item => organization(item) === from)) {
        throw new ReferralError(502, "invalid_referral_output");
      }
      current = source.request;
    }
  }

  return async (body, signal) => {
    const { patientSubject, referralId } = validateLookup(body);
    try {
      const context = await transferContext?.({ patientSubject, referralId });
      const { bundle, executionId } = context
        ? await fetchBundle("transfer-summary", transferProviderAppId, patientSubject, { transferId: referralId }, signal)
        : await fetchBundle("referral-summary", providerAppId, patientSubject, { referralId }, signal);
      const { request, patient } = readReferral(bundle, referralId);
      const [encounter] = entriesFor(bundle, "Encounter");
      const conditions = entriesFor(bundle, "Condition");
      const reasonId = request.reasonReference?.[0]?.reference?.replace(/^Condition\//, "");
      const condition = conditions.find(item => item.id === reasonId) ?? conditions[0];
      const chronicConditions = conditions.filter(item => item !== condition)
        .map(item => ({ name: item.code?.text ?? "", since: item.onsetDateTime ?? "" }));
      if (context && (!request.basedOn?.length || organization(request.requester) !== HOSPITAL_A ||
        !request.performer?.some(item => organization(item) === HOSPITAL_B))) {
        throw new ReferralError(502, "invalid_referral_output");
      }
      const allergy = await lookupAllergies?.(patientSubject, signal).catch(error => {
        throw new ReferralError(error.status ?? 502,
          error.code === "treatment_consent_required" ? "subject_consent_required" : "referral_allergies_unavailable");
      });
      if (allergy && entriesFor(allergy.bundle, "Patient")[0].id !== patient.id)
        throw new ReferralError(502, "invalid_referral_output");
      const receivedAt = now().toISOString();
      return { patientSubject, referralId, executionId, receivedAt, bundle, allergies: allergy?.bundle,
        ...(context ? { transferHistory: await history(request, patient, context, patientSubject, signal),
          ...(context.alreadyAccepted ? { alreadyAccepted: true } : {}) } : {}),
        referral: {
          referralId, issuedAt: encounter?.period?.start ?? receivedAt,
          fromFacility: organization(request.requester),
          toFacility: organization(request.performer?.[0]),
          urgency: ["stat", "asap"].includes(request.priority) ? "emergency" : request.priority ?? "routine",
          reason: reasonText(request),
          provisionalDiagnosis: { name: condition?.code?.text ?? "" },
          treatmentGiven: request.note?.map(item => item.text).filter(Boolean).join("; ") ?? "",
        },
        patient: { name: patient.name?.[0]?.text ?? "", birthDate: patient.birthDate ?? "", gender: patient.gender ?? "" },
        chronicConditions,
      };
    } catch (error) {
      if (error instanceof ReferralError || isCoreError(error)) throw error;
      if (error.code === "subject_consent_required") throw new ReferralError(403, "subject_consent_required");
      if (error.status === 403) throw new ReferralError(403, "referral_access_denied");
      if (["TimeoutError", "AbortError"].includes(error.name)) throw new ReferralError(504, "referral_timeout");
      throw new ReferralError(503, "core_unavailable");
    }
  };
}
