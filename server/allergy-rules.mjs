// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { matchesDrugAllergy } from "@junctura/health-contracts/fhir";
import drugs from "./registry-drugs.json" with { type: "json" };

export function findAllergyConflicts(items, allergies) {
  const conflicts = [];
  for (const { name } of items) {
    for (const { substance, severity } of allergies) {
      if (matchesDrugAllergy(name, substance, drugs)) {
        conflicts.push({ medicine: name, allergen: substance, severity });
      }
    }
  }
  return conflicts;
}
