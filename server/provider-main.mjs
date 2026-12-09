// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { createIntake } from "./intake.mjs";
import { HOSPITAL_B } from "./fhir.mjs";
import { createCosts } from "./costs.mjs";
import { createCoreAccess } from "./core.mjs";
import { loadConfig } from "./config.mjs";
import {
  createPrescriptions,
  loadPrescriptionCatalog,
} from "./prescriptions.mjs";
import { startPrescriptionProvider } from "./prescription-provider.mjs";
try {
  const c = loadConfig();
  if (!c.junctura || !c.provider)
    throw Error("Configure provider TLS and Bệnh viện B Core credentials first");
  const core = createCoreAccess({ config: c, timeoutMs: 1500 });
  const sdk = core.client;
  const service = createPrescriptions({
    junctura: sdk,
    catalog: loadPrescriptionCatalog(),
    hospitalId: HOSPITAL_B,
  });
  const intake = createIntake({ junctura: sdk, appId: c.appId });
  const costs = createCosts({ junctura: sdk });
  const server = startPrescriptionProvider(c, core.service, {
    verifyFhir: (...args) => core.runAsProvider(() => service.verifyFhir(...args)),
    dispense: (...args) => core.runAsProvider(() => service.dispense(...args)),
  }, {
    verify: (...args) => core.runAsProvider(() => costs.verify(...args)),
  }, (...args) => core.runAsProvider(() => intake.summary(...args)));
  server.on("error", () => {
    console.error("Bệnh viện B provider failed to listen");
    process.exitCode = 1;
  });
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => server.close(() => process.exit(0)));
} catch {
  console.error("Bệnh viện B provider configuration unavailable");
  process.exitCode = 1;
}
