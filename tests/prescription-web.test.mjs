// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { compileFunction } from "node:vm";

const requireWeb = createRequire(new URL("../web/package.json", import.meta.url));
const webInstalled = existsSync(new URL("../web/node_modules/typescript/package.json", import.meta.url));
const options = { skip: webInstalled ? false : "Install the web dependencies to run the prescription UI tests" };

async function loadComponents() {
  const ts = requireWeb("typescript");
  const fixtures = {
    "./Examination": { ExaminationFailure: () => null },
    "@junctura/health-ui": await import(new URL("../web/node_modules/@junctura/health-ui/dist/index.js", import.meta.url)),
  };
  for (const file of ["api.ts", "qr.ts", "Prescriptions.tsx"]) {
    const source = readFileSync(new URL(`../web/src/${file}`, import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
    });
    const exports = {};
    compileFunction(outputText, ["require", "exports"], { filename: file })(
      name => fixtures[name] ?? (name === "./auth" ? {} : requireWeb(name)), exports,
    );
    fixtures[`./${file.split(".")[0]}`] = exports;
  }
  return { ...fixtures["./api"], ...fixtures["./Prescriptions"] };
}

test("prescription consent names the allergy list", options, async () => {
  const { ApiError, PrescriptionFailure } = await loadComponents();
  const { createElement } = requireWeb("react");
  const { renderToStaticMarkup } = requireWeb("react-dom/server");
  const html = renderToStaticMarkup(createElement(PrescriptionFailure, {
    error: new ApiError(403, "treatment_consent_required"),
  }));
  assert.match(html, /danh sách dị ứng \(allergy-list\)/u);
  assert.doesNotMatch(html, /tóm tắt trước khám/u);
});

test("prescription details display and copy the exact Pharmacy payload", options, async t => {
  const { PrescriptionDetails } = await loadComponents();
  const { createElement } = requireWeb("react");
  const { JSDOM } = requireWeb("jsdom");
  const dom = new JSDOM("<!doctype html><body></body>");
  const writeText = t.mock.fn(async () => {});
  Object.defineProperty(dom.window.navigator, "clipboard", { value: { writeText } });
  for (const key of ["window", "document", "navigator"]) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key] });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  t.after(() => dom.window.close());
  const { render, fireEvent, act } = requireWeb("@testing-library/react/pure");
  const value = {
    id: "rx", prescriptionCode: "DT-TEST", medicationRequestId: "DT-TEST", hospitalId: "benh-vien-b",
    patientSubject: "12345678-1234-4123-8123-123456789abc",
    createdBy: { displayName: "Bác sĩ" },
    issuedAt: "2026-12-01T12:00:00Z", expiresAt: "2026-12-10T12:00:00Z", items: [],
  };
  const view = render(createElement(PrescriptionDetails, { value }));
  try {
    const payload = "DT-TEST|benh-vien-b";
    assert.equal(view.getByText(payload).tagName, "CODE");
    assert.ok(view.getByRole("img", { name: "Mã QR đơn thuốc" }));
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Sao chép" })));
    assert.deepEqual(writeText.mock.calls[0].arguments, [payload]);
    assert.equal(view.getByText("Đã sao chép mã đơn.").getAttribute("role"), "status");
  } finally {
    view.unmount();
  }
});
