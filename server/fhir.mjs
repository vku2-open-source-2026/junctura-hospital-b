// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { validateResource } from "@junctura/health-contracts/fhir";

export const HOSPITAL_A = "benh-vien-a";
export const HOSPITAL_B = "benh-vien-b";
export const HL7 = "http://terminology.hl7.org/CodeSystem/";
export const ref = (type, id) => ({ reference: `${type}/${id}` });
export const resources = bundle => bundle.entry.map(entry => entry.resource);
export const patientRef = resource => resource.subject?.reference ?? resource.patient?.reference;
export const entriesFor = (bundle, type) => resources(bundle).filter(item => item.resourceType === type);

// Records saved under earlier profiles can include coding alongside readable text.
export function storedTextConcept(concept) {
  if (typeof concept?.text !== "string" || !Object.hasOwn(concept, "coding")) return concept;
  const { coding, ...textConcept } = concept;
  return textConcept;
}

export async function writeFhir(junctura, collection, profile, resource, key) {
  if (validateResource(profile, resource).length) {
    throw new TypeError(`Invalid FHIR resource for ${profile}`);
  }
  return junctura.createRecord(collection, resource, key);
}
