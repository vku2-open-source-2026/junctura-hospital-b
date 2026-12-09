// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { AlertBanner, Badge, Button, EmptyState, PatientBanner, Section, SelectField, Skeleton, SourceBadge, TextAreaField, TextField, formatDateTime } from "@junctura/health-ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ReferralFailure } from "./ReferralFailure";
import { AdmissionFailure, AdmissionForm } from "./Admissions";
import { ApiError, lookupReferral, getDemoCases, decideReferral, type DemoCase, type ReferralResult } from "./api";
import type { OidcSettings } from "./auth";

type State = { kind: "idle" } | { kind: "loading"; patientSubject: string } | { kind: "success"; value: ReferralResult } | { kind: "error"; code: string; patientSubject: string };
const urgency = { routine: "Thông thường", urgent: "Khẩn", emergency: "Cấp cứu" };
export function Intake({ settings, demoEnabled = false, onShowQueue = () => {} }: { settings: OidcSettings; demoEnabled?: boolean; onShowQueue?: () => void }) {
  const [patientSubject, setPatientSubject] = useState("");
  const [referralId, setReferralId] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });
  const [validation, setValidation] = useState(false);
  const [examples, setExamples] = useState<DemoCase[]>([]);
  const [suggested, setSuggested] = useState<DemoCase | null>(null);
  const [demoError, setDemoError] = useState(false);
  useEffect(() => { const controller = new AbortController(); if (demoEnabled) getDemoCases(settings, controller.signal).then(value => { if (!controller.signal.aborted) setExamples(value.items); }).catch(() => { if (!controller.signal.aborted) setDemoError(true); }); return () => controller.abort(); }, [demoEnabled, settings.issuer, settings.clientId]);
  const pending = useRef<AbortController | null>(null);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; pending.current?.abort(); }, []);
  const invalidate = () => { generation.current++; pending.current?.abort(); setState({ kind: "idle" }); setValidation(false); setSuggested(null); };
  async function submit(event: FormEvent) {
    event.preventDefault();
    const subject = patientSubject.trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(subject) || !referralId.trim()) { setValidation(true); return; }
    pending.current?.abort();
    const controller = new AbortController(); pending.current = controller;
    const request = ++generation.current;
    setState({ kind: "loading", patientSubject: subject });
    try {
      const value = await lookupReferral(settings, { patientSubject: subject, referralId: referralId.trim() }, controller.signal);
      if (request !== generation.current) return;
      if (value.patientSubject !== subject || value.referralId !== referralId.trim()) throw new Error("context mismatch");
      setState({ kind: "success", value });
    } catch (error) {
      if (request !== generation.current || controller.signal.aborted) return;
      setState({ kind: "error", patientSubject: subject, code: error instanceof ApiError ? error.code : error instanceof DOMException && error.name === "TimeoutError" ? "referral_timeout" : "request_failed" });
    }
  }
  const activeSubject = state.kind === "loading" || state.kind === "error" ? state.patientSubject : state.kind === "success" ? state.value.patientSubject : null;
  return <div className="space-y-6">
    {activeSubject && <>
      <PatientBanner name="Họ tên: Chưa rõ" recordId={activeSubject} allergy={{ state: "unavailable", reason: "Xem dị ứng trong kết quả hồ sơ." }}
        extra={<><span>Năm sinh: Chưa rõ</span><span>Giới: Chưa rõ</span></>} />
    </>}

    {demoEnabled && <Section title="Thử bằng dữ liệu giả lập" description="Chọn tình huống để điền mã mẫu, sau đó bấm Tra cứu phiếu. Việc chọn mẫu không cấp quyền truy cập.">
      <div className="flex flex-wrap gap-2">{examples.map(item => <Button key={item.patientSubject} variant="secondary" onClick={() => { invalidate(); setSuggested(item); setPatientSubject(item.patientSubject); setReferralId(item.referralId); }}>{item.label}</Button>)}</div>
      {demoError && <p className="text-sm text-muted">Chưa tải được ca mẫu. Kiểm tra đăng nhập và chuẩn bị demo trước.</p>}
    </Section>}
    <Section title="Tra cứu phiếu chuyển tuyến" description="Dùng mã định danh Junctura do người bệnh cung cấp cùng mã phiếu của nơi chuyển.">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-2">
          <TextField label="Mã định danh Junctura của người bệnh" hint="Mã định danh do người bệnh cung cấp; không phải họ tên hay mã BHYT." required autoComplete="off" spellCheck={false}
            value={patientSubject} onChange={event => { invalidate(); setPatientSubject(event.target.value.trim()); }} error={validation ? "Kiểm tra và nhập lại mã định danh Junctura do người bệnh cung cấp." : undefined} />
          <TextField label="Mã phiếu chuyển tuyến" hint="Ví dụ CT-2026-000123; nhập đúng mã do nơi chuyển cung cấp." required autoComplete="off" maxLength={64}
            value={referralId} onChange={event => { invalidate(); setReferralId(event.target.value); }} />
        </div>
        <p className="text-sm text-muted">Mục đích: tiếp nhận chuyển tuyến. Junctura kiểm tra quyền và đồng thuận, ghi nhật ký mỗi lần gọi. Phiếu này không cho phép truy cập cấp cứu.</p>
        <Button type="submit" loading={state.kind === "loading"} disabled={state.kind === "loading"}>{state.kind === "loading" ? "Đang tra cứu…" : "Tra cứu phiếu"}</Button>
      </form>
    </Section>
    {state.kind === "idle" && <EmptyState title="Chưa tra cứu phiếu">Nhập hai mã ở trên để xem phiếu qua Junctura. Chưa có hồ sơ nào được tiếp nhận vào hàng đợi.</EmptyState>}
    {state.kind === "loading" && <Skeleton lines={5} />}
    {state.kind === "error" && <ReferralFailure code={state.code} />}
    {state.kind === "success" && <><ReferralDetails value={state.value} />
      {state.value.alreadyAccepted
        ? <AlertBanner level="info" title="Phiếu đã được tiếp nhận">Có thể xem lại lịch sử chuyển viện ở trên.</AlertBanner>
        : <IntakeDecision key={state.value.executionId} settings={settings} result={state.value} suggested={suggested}
          onShowQueue={onShowQueue} />}</>}
  </div>;
}
function IntakeDecision({ settings, result, suggested, onShowQueue }: {
  settings: OidcSettings; result: ReferralResult; suggested: DemoCase | null; onShowQueue: () => void;
}) {
  const [decision, setDecision] = useState<"tra-lai" | "chuyen-vien" | null>(null);
  const [reason, setReason] = useState("");
  const [destination, setDestination] = useState("");
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [resolved, setResolved] = useState<{ transferId?: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  if (resolved) return <AlertBanner level="info" title={resolved.transferId ? "Đã chuyển viện" : "Đã trả lại"}>
    {resolved.transferId ? `Bệnh viện A · Phiếu ${resolved.transferId}` : "Phiếu đã được trả về đơn vị gửi."}
  </AlertBanner>;
  function choose(value: typeof decision) {
    setDecision(value); setReason(""); setDestination(""); setError(null);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!decision) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setError(null);
    try {
      const outcome = await decideReferral(settings, { patientSubject: result.patientSubject, referralId: result.referralId,
        decision, reason: reason.trim(), ...(decision === "chuyen-vien" ? { destination } : {}) }, controller.signal);
      if (!controller.signal.aborted) setResolved(outcome);
    } catch (failure) { if (!controller.signal.aborted) setError(failure); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <>
    {!decision && <AdmissionForm settings={settings} result={result} suggested={suggested} onShowQueue={onShowQueue}
      onAccepted={result.bundle ? () => setAccepted(true) : undefined} />}
    {Boolean(result.bundle) && !accepted && <Section title="Quyết định chuyển tuyến">
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy} onClick={() => choose("tra-lai")}>Trả lại</Button>
        <Button variant="secondary" disabled={busy} onClick={() => choose("chuyen-vien")}>Chuyển viện</Button>
      </div>
      {decision && <form onSubmit={submit} className="space-y-4">
        {decision === "chuyen-vien" ? <>
          <SelectField label="Bệnh viện nhận" value={destination} onChange={event => setDestination(event.target.value)}
            disabled={busy} options={[{value:"", label:"Chọn bệnh viện"}, {value:"benh-vien-a", label:"Bệnh viện A"}]} />
          <SelectField label="Lý do chuyển viện" value={reason} onChange={event => setReason(event.target.value)}
            disabled={busy} options={[{value:"",label:"Chọn lý do"}, {value:"qua-tai",label:"Quá tải"},
              {value:"nguoi-benh-yeu-cau",label:"Người bệnh yêu cầu"}]} />
        </> : <TextAreaField label="Lý do trả lại" value={reason} required maxLength={200} disabled={busy}
          onChange={event => setReason(event.target.value)} />}
        <Button type="submit" loading={busy} disabled={busy || !reason.trim() || (decision === "chuyen-vien" && !destination)}>
          {decision === "chuyen-vien" ? "Xác nhận chuyển viện" : "Xác nhận trả lại"}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => choose(null)}>Quay lại</Button>
      </form>}
      {error ? <AdmissionFailure error={error} /> : null}
    </Section>}
  </>;
}
const facility = (id: string) => ({ "benh-vien-a": "Bệnh viện A", "benh-vien-b": "Bệnh viện B" }[id] ?? id);
const reason = (value: string) => ({ "qua-tai": "Quá tải", "nguoi-benh-yeu-cau": "Người bệnh yêu cầu" }[value] ?? value);
export function ReferralDetails({ value }: { value: ReferralResult }) {
  const item = value.referral;
  const isTransfer = Boolean(value.transferHistory);
  const source = value.bundle?.entry.map(entry => entry.resource) ?? [];
  const allergyList = (resources: typeof source) => resources.filter(resource => resource.resourceType === "AllergyIntolerance")
    .map(resource => [resource.code?.text, ...resource.reaction?.flatMap(reaction =>
      reaction.manifestation?.map(item => item.text) ?? []) ?? []].filter(Boolean).join(" · ")).join(", ");
  const clinicAllergies = value.allergies && allergyList(value.allergies.entry.map(entry => entry.resource));
  return <>
    <Section title={isTransfer ? "Tiếp nhận chuyển viện" : `Phiếu ${item.referralId}`}>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-line bg-surface p-4">
          {isTransfer && <h3 className="font-semibold">Hồ sơ từ Bệnh viện A</h3>}
          <div className="flex flex-wrap gap-2"><SourceBadge source={isTransfer ? "Bệnh viện A" : "Clinic"} unit={item.fromFacility} />
            <Badge>{value.bundle ? "Lượt khám nguồn" : "Phát hành"} {formatDateTime(item.issuedAt)}</Badge>
            <Badge tone={item.urgency === "routine" ? "neutral" : "warn"}>Mức khẩn: {urgency[item.urgency]}</Badge></div>
          <dl className="grid gap-3 sm:grid-cols-2">
            {[["Người bệnh", [value.patient?.name, value.patient?.birthDate && `sinh ${value.patient.birthDate}`, value.patient?.gender && ({ male: "nam", female: "nữ" } as Record<string, string>)[value.patient.gender]].filter(Boolean).join(" · ")],
              ["Bệnh lý đang theo dõi", value.chronicConditions?.map(c => c.since ? `${c.name} (từ ${c.since.slice(0, 4)})` : c.name).join("; ")],
              ["Phiếu", item.referralId], ["Nơi chuyển", facility(item.fromFacility)], ["Nơi nhận", facility(item.toFacility)],
              ["Lý do chuyển", reason(item.reason)], ["Chẩn đoán sơ bộ", item.provisionalDiagnosis.name],
              ...(isTransfer ? [
                ["Kết thúc lượt khám", source.find(resource => resource.resourceType === "Encounter")?.period?.end],
                ["Thuốc đã kê", source.filter(resource => resource.resourceType === "MedicationRequest").map(resource => resource.medicationCodeableConcept?.text).filter(Boolean).join(", ")],
                ["Dị ứng trong hồ sơ chuyển", allergyList(source)],
              ] : [["Xử trí đã làm", item.treatmentGiven]])].map(([label, description]) => <div key={label} className="min-w-0">
                <dt className="text-sm text-muted">{label}</dt><dd className="whitespace-pre-wrap break-words text-ink">{description || "Chưa ghi nhận"}</dd>
              </div>)}
          </dl>
        </div>
        <div className="space-y-3 rounded-lg border border-line bg-surface p-4">
          <h3 className="font-semibold">Dị ứng từ Clinic</h3>
          <SourceBadge source="Clinic" />
          <p>{clinicAllergies || (value.allergies ? "Clinic chưa ghi nhận dị ứng." : "Chưa lấy được dữ liệu dị ứng.")}</p>
        </div>
      </div>
    </Section>
    {value.transferHistory && <Section title="Lịch sử chuyển viện">
      <ol className="list-decimal space-y-2 pl-6">{value.transferHistory.map(step =>
        <li key={step.id}><strong>{facility(step.from)} → {facility(step.to)}</strong> · {step.id}{step.reason && ` · ${reason(step.reason)}`}</li>
      )}</ol>
    </Section>}
  </>;
}
