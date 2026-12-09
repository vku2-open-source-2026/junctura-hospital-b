// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { createCoreAccess } from "./core.mjs";
import { createIntake } from "./intake.mjs";
import { HOSPITAL_B } from "./fhir.mjs";
import { createCosts } from "./costs.mjs";
import { createEmergency } from "./emergency.mjs";
import { createPrescriptions, loadPrescriptionCatalog } from "./prescriptions.mjs";
import { startPrescriptionProvider } from "./prescription-provider.mjs";
import { createExaminations } from "./examinations.mjs";
import { createPrevisitLookup, createAllergyLookup } from "./previsit.mjs";
import { createAdmissions } from "./admissions.mjs";
import { demoCases, emergencyDemo } from "./demo.mjs";
import { readFileSync, existsSync } from "node:fs";
import { createReferralLookup } from "./referrals.mjs";
import { createServer } from "node:http";
import { createApp } from "./app.mjs";
import { loadConfig } from "./config.mjs";
import { createVerifier } from "./jwt.mjs";
import { loadStaff } from "./staff.mjs";

try {
  let config = loadConfig();
  const flag = process.argv.indexOf("--port");
  if (flag !== -1) {
    const port = Number(process.argv[flag + 1]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("--port requires a valid port.");
    config = Object.freeze({ ...config, port });
  }
  if (process.argv.includes("--demo")) config = Object.freeze({ ...config, demoEnabled: true });
  const subjects = existsSync(config.subjectsFile) ? JSON.parse(readFileSync(config.subjectsFile, "utf8")) : {};
  const examples = config.demoEnabled ? demoCases(config.healthDir, subjects) : undefined;
  const staff = loadStaff(config);
  const verifier = createVerifier({ issuer: config.issuer, keysBase: config.issuerInternal, clientId: config.webClientId });
  const core = createCoreAccess({ config });
  const junctura = core.client;
  // Capability lookups run on the enrolled backend in the app-wide scope, under the
  // consent the patient gave to Hospital; records stay on the physician's delegated bearer.
  const capabilities = core.service ?? junctura;
  const lookupAllergies = createAllergyLookup({ junctura: capabilities, providerAppId: config.referralProviderAppId });
  const intake = junctura && createIntake({ junctura, appId: config.appId, peerAppId: config.transferProviderAppId, lookupReferral: (...args) => lookupReferral(...args) });
  const lookupReferral = createReferralLookup({ junctura: capabilities, providerAppId: config.referralProviderAppId,
    transferProviderAppId: config.transferProviderAppId, transferContext: intake?.transferContext,
    localTransfer: intake?.summary, lookupAllergies });
  const admissions = createAdmissions({ junctura, appId: config.appId, facility: config.facility, lookupReferral, intake });
  const examinations = createExaminations({ junctura, admissions, lookupSummary: createPrevisitLookup({ junctura: capabilities, providerAppId: config.referralProviderAppId }) });
  const prescriptions = createPrescriptions({ junctura, examinations, catalog: loadPrescriptionCatalog(), lookupAllergies, hospitalId: HOSPITAL_B });
  const emergency = createEmergency({junctura,appId:config.appId,providerAppId:config.referralProviderAppId,lookups:{"pre-visit-summary":createPrevisitLookup({junctura:capabilities,providerAppId:config.referralProviderAppId}),"allergy-list":createAllergyLookup({junctura:capabilities,providerAppId:config.referralProviderAppId})}});
  const emergencyExample = config.demoEnabled ? emergencyDemo(config.healthDir,subjects) : undefined;
  const costs = createCosts({junctura,examinations});
  // Ticket redemption stays app-wide. Record verification can use the unit token.
  const provider = startPrescriptionProvider(config, core.service, {
    verifyFhir: (...args) => core.runAsProvider(() => prescriptions.verifyFhir(...args)),
    dispense: (...args) => core.runAsProvider(() => prescriptions.dispense(...args)),
  }, {
    verify: (...args) => core.runAsProvider(() => costs.verify(...args)),
  }, intake && ((...args) => core.runAsProvider(() => intake.summary(...args))));
  provider?.on("error", error => { console.error(`Provider failed (${error.code ?? "provider_error"}).`); server.close(); process.exitCode = 1; });
  const server = createServer(createApp({ config, staff, verifier, lookupReferral, intake, admissions, examinations, prescriptions, costs, emergency, emergencyExample, examples, runAsUser: core.runAsUser }));
  server.on("error", error => { console.error(`Bệnh viện B could not start (${error.code ?? "server_error"}).`); process.exitCode = 1; });
  server.listen(config.port, config.host, () => console.log(`Bệnh viện B listening on http://${config.host}:${server.address().port}`));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { provider?.close(); server.close(() => process.exit(0)); });
} catch (error) { console.error(error.message); process.exitCode = 1; }
