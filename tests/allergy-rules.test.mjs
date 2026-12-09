// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { findAllergyConflicts } from "../server/allergy-rules.mjs";

test("matches registry drug groups and normalized names", () => {
  const severity = "severe";
  for (const [medicine, allergen] of [
    ["Amoxicillin", "Penicillin"],
    ["Ámoxicillin", "AMOXICILLIN"],
    ["Aspirin", "salicylate"],
    ["Đậu phộng", "Dau phong"],
  ]) {
    assert.deepEqual(findAllergyConflicts([{ name: medicine }], [{ substance: allergen, severity }]),
      [{ medicine, allergen, severity }]);
  }
  for (const [name, substance] of [["Aspirin", "Penicillin"], ["Unknown", "Penicillin"], ["Aspirin", "Asp"]]) {
    assert.deepEqual(findAllergyConflicts([{ name }], [{ substance, severity }]), []);
  }
});
