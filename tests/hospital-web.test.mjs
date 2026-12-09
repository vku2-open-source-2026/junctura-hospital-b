// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { after, afterEach, before } from "node:test";
import { compileFunction } from "node:vm";
import { createApp } from "../server/app.mjs";
import { buildStaff } from "../server/staff.mjs";

const requireWeb = createRequire(new URL("../web/package.json", import.meta.url));
const webInstalled = existsSync(new URL("../web/node_modules/typescript/package.json", import.meta.url));
const options = { skip: !webInstalled && "Install web dependencies to run the Hospital UI tests" };
const settings = { issuer: "https://id.example.test", clientId: "hospital" };
const subject = "33333333-3333-4333-8333-33333333333a";
const reason = "Cần kiểm tra dị ứng để cấp cứu người bệnh";
const emptyHistory = { items: [], atCapacity: false, reviewVisibility: "administrator" };
let dom, load, createElement, testing, userEvent;
const globals = new Map();

before(async () => {
  if (!webInstalled) return;
  const { JSDOM } = requireWeb("jsdom");
  dom = new JSDOM("<!doctype html><body></body>", { url: "https://hospital.example.test/" });
  for (const name of ["window", "document", "navigator", "location"]) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  }
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  ({ createElement } = requireWeb("react"));
  testing = requireWeb("@testing-library/react/pure");
  ({ default: userEvent } = requireWeb("@testing-library/user-event"));
  const ts = requireWeb("typescript");
  const modules = new Map([
    ["./auth", { freshAccessToken: async () => "test-session", loadSession: () => ({}) }],
    ["@junctura/health-ui", await import(new URL("../web/node_modules/@junctura/health-ui/dist/index.js", import.meta.url))],
  ]);
  load = name => {
    if (modules.has(name)) return modules.get(name);
    if (!name.startsWith("./")) return requireWeb(name);
    const base = new URL(name.slice(2), new URL("../web/src/", import.meta.url));
    const file = [".tsx", ".ts"].map(ext => new URL(base.href + ext)).find(existsSync);
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
    });
    const exports = {};
    modules.set(name, exports);
    compileFunction(outputText, ["require", "exports"], { filename: file.pathname })(load, exports);
    return exports;
  };
});
afterEach(() => testing?.cleanup());
after(() => {
  dom?.window.close();
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

test("intake preserves the whole pasted patient identifier and validates on submission", options, async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 404 }));
  const user = userEvent.setup();
  const view = testing.render(createElement(load("./Intake").Intake, { settings }));
  const field = view.getByLabelText(/Mã định danh Junctura/);
  await user.type(view.getByRole("textbox", { name: "Mã phiếu chuyển tuyến" }), "CT-TEST");
  await user.type(field, "nhập nhầm");
  assert.equal(field.getAttribute("aria-invalid"), null);
  await user.click(view.getByRole("button", { name: "Tra cứu phiếu" }));
  assert.equal(field.getAttribute("aria-invalid"), "true");
  assert.equal(request.mock.calls.filter(call => call.arguments[0] === "/api/referrals/lookup").length, 0);
  await user.clear(field);
  await user.paste(` ${subject.toUpperCase()} `);
  assert.equal(field.value, subject.toUpperCase());
  await user.click(view.getByRole("button", { name: "Tra cứu phiếu" }));
  assert.deepEqual(JSON.parse(request.mock.calls.find(call => call.arguments[0] === "/api/referrals/lookup").arguments[1].body), { patientSubject: subject, referralId: "CT-TEST" });
});

test("emergency preserves the pasted identifier and keeps an overlong reason editable in step two", options, async t => {
  const request = t.mock.method(globalThis, "fetch", async path => Response.json(
    path === "/api/emergency/history" ? emptyHistory : {}, { status: path.endsWith("/access") ? 503 : 200 },
  ));
  const user = userEvent.setup();
  const view = testing.render(createElement(load("./Emergency").Emergency, { settings }));
  const field = view.getByLabelText(/Mã định danh Junctura/);
  const prepare = view.getByRole("button", { name: "Nhập lý do truy cập cấp cứu" });
  await user.type(field, "mã sai");
  await user.click(view.getByRole("checkbox"));
  await user.click(prepare);
  assert.equal(field.getAttribute("aria-invalid"), "true");
  assert.equal(view.queryByRole("dialog"), null);
  await user.clear(field);
  await user.paste(` ${subject} `);
  assert.equal(field.value, subject);
  await user.click(view.getByRole("checkbox"));
  await user.click(prepare);
  const textarea = view.getByRole("textbox", { name: "Lý do truy cập khẩn cấp" });
  await user.paste(reason);
  await user.click(view.getByRole("button", { name: "Tiếp tục" }));
  const dialog = view.getByRole("dialog", { name: "Xác nhận truy cập khẩn cấp" });
  assert.equal(document.activeElement, textarea);
  const longReason = "a".repeat(501);
  await user.paste(longReason);
  const confirm = testing.within(dialog).getByRole("button", { name: "Xác nhận truy cập khẩn cấp" });
  await user.click(confirm);
  assert.equal(view.getByRole("dialog"), dialog);
  assert.match(testing.within(dialog).getByRole("alert").textContent, /tối đa 500 ký tự/);
  assert.equal(textarea.value, reason + longReason);
  assert.equal(document.activeElement, textarea);
  assert.equal(request.mock.calls.some(call => call.arguments[0].endsWith("/access")), false);
  await user.clear(textarea);
  await user.paste(reason);
  await user.click(confirm);
  const access = request.mock.calls.find(call => call.arguments[0].endsWith("/access"));
  assert.deepEqual(JSON.parse(access.arguments[1].body).patientSubject, subject);
  assert.equal(JSON.parse(access.arguments[1].body).justification, reason);
});

test("emergency counts down to expiry and removes the displayed clinical data", options, async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: new Date("2026-12-05T10:00:00Z") });
  t.mock.method(globalThis, "fetch", async (path, init) => {
    if (path === "/api/emergency/history") return Response.json(emptyHistory);
    return Response.json({
      ...JSON.parse(init.body), summary: {
        allergyState: "recorded",
        allergies: [{ substance: "Dị ứng giả lập", severity: "mild", reaction: "Nổi mẩn" }],
        updatedAt: new Date().toISOString(),
      },
      expiresAt: new Date(Date.now() + 300000).toISOString(), receivedAt: new Date().toISOString(),
    });
  });
  const { act, fireEvent, render } = testing;
  const view = render(createElement(load("./Emergency").Emergency, { settings, initialSubject: subject }));
  fireEvent.change(view.getByLabelText(/Dữ liệu cần truy cập/), { target: { value: "allergy-list" } });
  fireEvent.click(view.getByRole("checkbox"));
  fireEvent.click(view.getByRole("button", { name: "Nhập lý do truy cập cấp cứu" }));
  fireEvent.change(view.getByRole("textbox", { name: "Lý do truy cập khẩn cấp" }), { target: { value: reason } });
  fireEvent.click(view.getByRole("button", { name: "Tiếp tục" }));
  await act(async () => fireEvent.click(view.getByRole("button", { name: "Xác nhận truy cập khẩn cấp" })));
  assert.match(view.getByRole("timer").textContent, /5:00/);
  assert.ok(view.getByText("Dị ứng giả lập", { exact: true }));
  await act(async () => t.mock.timers.tick(299000));
  assert.match(view.getByRole("timer").textContent, /0:01/);
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(view.queryByRole("timer"), null);
  assert.equal(view.queryByText("Dị ứng giả lập", { exact: true }), null);
  assert.ok(view.getByText(/Đã đóng màn xem sau thời hạn/));
});

test("emergency history explains linked and unlinked requests without displaying execution IDs", options, async t => {
  const entry = {
    patientSubject: subject, capability: "allergy-list", justification: reason,
    createdBy: { displayName: "Bác sĩ giả lập" }, requestedAt: "2026-12-05T10:00:00Z",
  };
  t.mock.method(globalThis, "fetch", async () => Response.json({ ...emptyHistory, items: [
    { ...entry, operationId: "first", executionId: "technical-id", state: "unavailable" },
    { ...entry, operationId: "second", executionId: null, state: "unlinked" },
  ] }));
  const view = testing.render(createElement(load("./Emergency").Emergency, { settings }));
  assert.ok(await view.findByText("Đã gửi yêu cầu, phiên này chưa xem được kết quả"));
  assert.ok(view.getByText("Chưa xác nhận đã gửi yêu cầu"));
  assert.doesNotMatch(view.container.textContent, /technical-id/);
});

test("queue shows cancelled visits separately and only the failed row shows a call error", options, async t => {
  const row = { status: "waiting", admittedAt: "2026-12-05T10:00:00Z", urgency: "routine" };
  const items = [
    { ...row, id: "first", patientName: "Ca một" },
    { ...row, id: "second", patientName: "Ca hai" },
    { ...row, id: "third", patientName: "Ca đã hủy", status: "cancelled" },
    { ...row, id: "fourth", patientName: "Ca chưa rõ", status: "unavailable" },
  ];
  const request = t.mock.method(globalThis, "fetch", async path => path === "/api/admissions"
    ? Response.json({ items, atCapacity: false }) : Response.json({ error: "admission_task_unavailable" }, { status: 409 }));
  const view = testing.render(createElement(load("./Admissions").HospitalQueue, { settings, onIntake() {} }));
  await view.findByText("Đã hủy lượt", { exact: false });
  const cancelled = testing.within(view.getByRole("list", { name: "Lượt đã hủy" }));
  const unknown = testing.within(view.getByRole("list", { name: "Lượt cần kiểm tra" }));
  assert.ok(cancelled.getByText("Ca đã hủy"));
  assert.ok(unknown.getByText("Ca chưa rõ"));
  assert.equal(unknown.queryByText("Ca đã hủy"), null);
  await testing.act(async () => testing.fireEvent.click(view.getByRole("button", { name: "Gọi vào khám: Ca một" })));
  assert.match(view.getByRole("alert").closest("li").textContent, /Ca một/);
  const second = view.getByRole("button", { name: "Gọi vào khám: Ca hai" });
  assert.equal(second.disabled, false);
  await testing.act(async () => testing.fireEvent.click(second));
  assert.equal(request.mock.calls.at(-1).arguments[0], "/api/admissions/second/call");
});

test("queue completes a called visit and confirms cancellation with a reason before moving the visit", options, async t => {
  const user = userEvent.setup();
  const row = { admittedAt: "2026-12-05T10:00:00Z", urgency: "routine", referralId: "CT-TEST" };
  const waiting = { ...row, id: "waiting", patientName: "Ca đang chờ", status: "waiting" };
  const called = { ...row, id: "called", patientName: "Ca đã gọi", status: "called" };
  const blocked = { ...called, id: "with-note", patientName: "Ca có ghi nhận" };
  const requests = [];
  t.mock.method(globalThis, "fetch", async (path, init) => {
    if (path === "/api/admissions") return Response.json({ items: [waiting, called, blocked], atCapacity: false });
    const body = JSON.parse(init.body);
    requests.push([path, body]);
    if (path === "/api/admissions/called/complete") return Response.json({ admission: { ...called, status: "done" } });
    if (path === "/api/admissions/waiting/cancel") return Response.json({ admission: { ...waiting, status: "cancelled", cancellationReason: body.reason } });
    return Response.json({ error: "admission_has_exam_notes" }, { status: 409 });
  });
  const onExamine = t.mock.fn();
  const view = testing.render(createElement(load("./Admissions").HospitalQueue, { settings, onIntake() {}, onExamine }));
  const active = testing.within(await view.findByRole("list", { name: "Người bệnh đang chờ" }));
  const seen = testing.within(view.getByRole("list", { name: "Người bệnh đã được gọi" }));
  assert.equal(active.queryByRole("button", { name: /Đã khám xong/ }), null);
  await user.click(seen.getByRole("button", { name: "Đã khám xong: Ca đã gọi" }));
  const done = testing.within(await view.findByRole("list", { name: "Lượt đã khám xong" }));
  assert.equal(seen.queryByText(called.patientName), null);
  assert.equal(done.queryByRole("button", { name: /Hủy lượt/ }), null);
  await user.click(done.getByRole("button", { name: "Mở hồ sơ: Ca đã gọi" }));
  assert.deepEqual(onExamine.mock.calls[0].arguments, [called.id]);

  await user.click(active.getByRole("button", { name: "Hủy lượt: Ca đang chờ" }));
  let dialog = testing.within(view.getByRole("dialog", { name: "Xác nhận hủy lượt" }));
  let confirm = dialog.getByRole("button", { name: "Xác nhận hủy lượt" });
  assert.equal(confirm.disabled, true);
  const input = dialog.getByRole("textbox", { name: "Lý do hủy" });
  testing.fireEvent.change(input, { target: { value: " abc " } });
  assert.equal(confirm.disabled, true);
  testing.fireEvent.change(input, { target: { value: "a".repeat(201) } });
  assert.equal(confirm.disabled, true);
  testing.fireEvent.change(input, { target: { value: " Người bệnh xin về " } });
  assert.equal(confirm.disabled, false);
  assert.equal(requests.length, 1);
  await user.click(confirm);
  const cancelled = testing.within(await view.findByRole("list", { name: "Lượt đã hủy" }));
  assert.equal(view.queryByRole("button", { name: "Gọi vào khám: Ca đang chờ" }), null);
  assert.ok(cancelled.getByText(/Lý do hủy: Người bệnh xin về/));
  assert.equal(cancelled.queryByRole("button"), null);
  assert.deepEqual(requests, [["/api/admissions/called/complete", {}], ["/api/admissions/waiting/cancel", { reason: "Người bệnh xin về" }]]);

  await user.click(seen.getByRole("button", { name: "Hủy lượt: Ca có ghi nhận" }));
  dialog = testing.within(view.getByRole("dialog", { name: "Xác nhận hủy lượt" }));
  confirm = dialog.getByRole("button", { name: "Xác nhận hủy lượt" });
  await user.type(dialog.getByRole("textbox", { name: "Lý do hủy" }), "Người bệnh xin về");
  await user.click(confirm);
  assert.match((await dialog.findByRole("alert")).textContent, /đã có ghi nhận khám nên không thể hủy/);
  await user.click(dialog.getByRole("button", { name: "Quay lại" }));
  assert.ok(seen.getByText(blocked.patientName));
});

for (const [status, hasNote] of [["called", true], ["done", true], ["done", false], ["cancelled", true]]) {
  test(`examination shows the right actions for ${status} with ${hasNote ? "a saved note" : "no notes"}`, options, async t => {
    const admission = { id: "55555555-5555-4555-8555-555555555555", patientSubject: subject, patientName: "Người bệnh giả lập",
      birthYear: 1990, sex: "unknown", referralId: "CT-TEST", status };
    const note = { id: "note", reason: "Đau họng", findings: "Họng đỏ", diagnosis: { name: "Viêm họng" },
      plan: "Theo dõi tại nhà", createdBy: { displayName: "Bác sĩ giả lập" }, createdAt: "2026-12-05T10:00:00Z" };
    t.mock.method(globalThis, "fetch", async path => {
      if (path === "/api/admissions") return Response.json({ items: [] });
      assert.equal(path, "/api/examinations/open");
      return Response.json({ admission, notes: hasNote ? [note] : [], atCapacity: false });
    });
    const onPrescribe = t.mock.fn(), onCosts = t.mock.fn();
    const view = testing.render(createElement(load("./Examination").Examination, {
      settings, initialId: admission.id, onQueue() {}, onPrescribe, onCosts,
    }));
    await view.findByText("Ghi nhận tại bệnh viện");
    const saveButton = view.queryByRole("button", { name: "Lưu ghi nhận khám" });
    if (status === "called") {
      assert.ok(saveButton);
    } else {
      assert.equal(saveButton, null);
      assert.equal(view.queryAllByRole("textbox").length, 0);
      assert.ok(view.getByText("Ghi nhận đã lưu ở chế độ chỉ đọc."));
    }
    if (hasNote) {
      const saved = testing.within(view.getByRole("list", { name: "Các ghi nhận khám tại bệnh viện" }));
      for (const value of [note.reason, note.findings, note.diagnosis.name, note.plan]) assert.ok(saved.getByText(value));
      if (status === "called" || status === "done") {
        testing.fireEvent.click(saved.getByRole("button", { name: "Kê đơn từ ghi nhận này" }));
        testing.fireEvent.click(saved.getByRole("button", { name: "Lập chi phí từ ghi nhận này" }));
        assert.deepEqual(onPrescribe.mock.calls[0].arguments, [admission.id, note.id]);
        assert.deepEqual(onCosts.mock.calls[0].arguments, [admission.id, note.id]);
      } else {
        assert.equal(saved.queryAllByRole("button").length, 0);
      }
    } else {
      assert.ok(view.getByText("Chưa có ghi nhận khám"));
      assert.doesNotMatch(view.container.textContent, /Nhập kết quả khám bên trên/);
    }
  });
}

test("landing and the 403 page explain the doctor requirement for a non-physician", options, async t => {
  const staff = buildStaff({ users: [
    { app: "junctura-hospital-b", role: "receptionist", subject: "reception", username: "reception" },
  ] });
  const handler = createApp({
    config: { ...settings, webClientId: settings.clientId, facility: "Bệnh viện thử nghiệm" }, staff,
    verifier: async () => ({ sub: "reception", preferred_username: "reception", exp: Date.now() / 1000 + 60 }),
  });
  const statuses = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    let status, body;
    await handler({ url, method: "GET", headers: { authorization: init.headers?.Authorization } }, {
      writeHead: code => { status = code; }, end: value => { body = value; },
    });
    statuses.push(status);
    return new Response(body, { status });
  });
  const { DisplayPrefsProvider } = load("@junctura/health-ui");
  const landing = testing.render(createElement(DisplayPrefsProvider, null,
    createElement(load("./Landing").Landing, { onSignIn() {} })));
  assert.ok(landing.getByText("Dành cho bác sĩ bệnh viện"));
  assert.doesNotMatch(landing.container.textContent, /Nhân viên tiếp nhận|và nhân viên bệnh viện/);
  landing.unmount();
  const { App } = load("./App");
  const page = testing.render(createElement(App));
  assert.ok(await page.findByText(/Chỉ tài khoản bác sĩ của bệnh viện đã được cấp quyền/));
  assert.deepEqual(statuses, [200, 403]);
});
