// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { AlertBanner, Badge, Button, Dialog, EmptyState, ErrorState, PermissionState, QueueList, Section, SelectField, Skeleton, TextAreaField, TextField } from "@junctura/health-ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, callAdmission, cancelAdmission, completeAdmission, confirmAdmission, listAdmissions, type Admission, type DemoCase, type ReferralResult } from "./api";
import type { OidcSettings } from "./auth";
import { ReferralFailure } from "./ReferralFailure";
export function AdmissionFailure({ error }: { error: unknown }) {
  const code = error instanceof ApiError ? error.code : "admissions_unavailable";
  if (["subject_consent_required", "referral_access_denied", "sign_in_required", "invalid_token"].includes(code)) return <ReferralFailure code={code} />;
  if (error instanceof ApiError && error.status === 401) return <ReferralFailure code="sign_in_required" />;
  if (error instanceof ApiError && error.status === 403) return <PermissionState>Liên hệ quản trị viên để kiểm tra quyền bệnh viện.</PermissionState>;
  const message = code === "invalid_admission" ? "Nhập tên, kiểm tra năm sinh và xác nhận đã đối chiếu đúng người bệnh."
    : code === "transfer_review_required" ? "Xác nhận đã đối chiếu hồ sơ chuyển viện với dị ứng từ Clinic."
    : code === "wrong_destination" ? "Phiếu không ghi bệnh viện này là nơi nhận. Liên hệ đơn vị chuyển tuyến để đối chiếu."
    : code === "admission_workflow_missing" ? "Quy trình tiếp nhận chưa được quản trị viên cấu hình. Liên hệ đơn vị vận hành."
    : code === "admission_capacity_reached" ? "Môi trường demo đã đạt giới hạn 100 bản ghi. Liên hệ quản trị viên."
    : "Chưa xác nhận được kết quả. Làm mới hàng đợi để kiểm tra trước khi thao tác lại; hệ thống sẽ nhận diện lượt đã tiếp nhận.";
  return <ErrorState title="Chưa hoàn tất thao tác tiếp nhận">{message}</ErrorState>;
}
export function AdmissionForm({ settings, result, suggested, onShowQueue, onAccepted }: { settings: OidcSettings; result: ReferralResult; suggested?: DemoCase | null; onShowQueue: () => void; onAccepted?: () => void }) {
  const [name, setName] = useState(suggested?.patientName ?? "");
  const [year, setYear] = useState(suggested ? String(suggested.birthYear) : "");
  const [sex, setSex] = useState(suggested?.sex ?? "unknown");
  const [checked, setChecked] = useState(false);
  const [transferReviewed, setTransferReviewed] = useState(false);
  const needsReview = Boolean(result.transferHistory);
  const [busy, setBusy] = useState(false);
  const canAccept = checked && Boolean(name.trim()) && !busy && (!needsReview || (Boolean(result.allergies) && transferReviewed));
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<{admission: Admission; created: boolean} | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canAccept) return;
    setError(null); setBusy(true);
    const controller = new AbortController(); pending.current = controller;
    try { const value = await confirmAdmission(settings, { patientSubject: result.patientSubject, referralId: result.referralId,
      patientName: name, birthYear: year ? Number(year) : null, sex, identityConfirmed: checked, ...(needsReview ? { transferReviewed } : {}) }, controller.signal);
      if (!controller.signal.aborted) { setDone(value); onAccepted?.(); }
    } catch (failure) { if (!controller.signal.aborted) setError(failure); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  if (done) return <Section title={done.created ? "Đã tiếp nhận" : "Phiếu này đã được tiếp nhận trước đó"}>
    <AlertBanner level="info" title={done.admission.status === "called" ? "Người bệnh đã được gọi vào khám" : "Lượt tiếp nhận đã được lưu trên Junctura"}>
      {done.admission.patientName} · {done.admission.referralId}. Không tạo thêm lượt khi bấm lặp.
    </AlertBanner><Button onClick={onShowQueue}>Xem hàng đợi</Button>
  </Section>;
  return <Section title="Xác nhận tiếp nhận" description="Đối chiếu trực tiếp với người bệnh hoặc giấy tờ. Thông tin dưới đây do bệnh viện nhập, không lấy từ hợp đồng phiếu.">
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Họ tên đã đối chiếu" required maxLength={160} autoComplete="off" value={name} disabled={busy} onChange={event => setName(event.target.value)} />
        <TextField label="Năm sinh (nếu biết)" type="number" min={1900} max={new Date().getFullYear()} value={year} disabled={busy} onChange={event => setYear(event.target.value)} />
        <SelectField label="Giới đã đối chiếu" value={sex} disabled={busy} onChange={event => setSex(event.target.value)} options={[{value:"unknown",label:"Chưa rõ"},{value:"male",label:"Nam"},{value:"female",label:"Nữ"}]} />
      </div>
      <label className="flex items-start gap-2 text-sm text-ink"><input type="checkbox" checked={checked} required disabled={busy} onChange={event => setChecked(event.target.checked)} />Tôi đã đối chiếu mã người bệnh và phiếu chuyển tuyến với đúng người đang tiếp nhận.</label>
      {needsReview && <label className="flex items-start gap-2 text-sm text-ink"><input type="checkbox" checked={transferReviewed} required disabled={busy || !result.allergies} onChange={event => setTransferReviewed(event.target.checked)} />Tôi đã đối chiếu hồ sơ Bệnh viện A với dị ứng từ Clinic.</label>}
      <p className="text-sm text-muted">Bệnh viện kiểm tra lại quyền xem phiếu trước khi tạo lượt mới. Thao tác sẽ lưu thông tin tối thiểu vào Core và tạo quy trình chờ gọi vào khám.</p>
      <Button type="submit" loading={busy} disabled={!canAccept}>{busy ? "Đang xác nhận…" : result.bundle ? "Nhận" : "Xác nhận tiếp nhận"}</Button>
    </form>
    {error ? <AdmissionFailure error={error} /> : null}
  </Section>;
}
export function HospitalQueue({ settings, onIntake, onExamine }: { settings: OidcSettings; onIntake: () => void; onExamine?: (id: string) => void }) {
  const [items, setItems] = useState<Admission[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Admission | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [capacity, setCapacity] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setError(null); setActionError(null); setItems(null);
    listAdmissions(settings, controller.signal).then(value => { if (!controller.signal.aborted) { setItems(value.items); setCapacity(value.atCapacity); } })
      .catch(failure => { if (!controller.signal.aborted) setError(failure); });
    return () => controller.abort();
  }, [settings.issuer, settings.clientId, refresh]);
  const reasonLength = [...reason.trim()].length;
  async function update(item: Admission, action: "call" | "complete" | "cancel") {
    setBusy(true); setActionError(null);
    try {
      const { admission } = action === "call" ? await callAdmission(settings, item.id)
        : action === "complete" ? await completeAdmission(settings, item.id)
          : await cancelAdmission(settings, item.id, reason.trim());
      if (action === "call" && admission.status === "waiting") {
        setActionError({ id: item.id, message: "Chưa xác nhận được lượt gọi. Hãy làm mới hàng đợi để kiểm tra." });
      } else if (action === "call") {
        setRefresh(value => value + 1);
      } else {
        setItems(values => values?.map(value => value.id === item.id ? admission : value) ?? null);
        setCancelTarget(null);
      }
    } catch (failure) {
      const code = failure instanceof ApiError ? failure.code : null;
      const message = failure instanceof ApiError && failure.status === 401 ? "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại để tiếp tục."
        : code === "admission_cancelled" ? "Lượt này đã hủy. Hãy làm mới hàng đợi."
        : code === "admission_has_exam_notes" ? "Lượt này đã có ghi nhận khám nên không thể hủy."
        : code === "invalid_cancellation_reason" ? "Nhập lý do hủy từ 5 đến 200 ký tự."
        : code === "admission_status_conflict" ? "Thao tác này không phù hợp với trạng thái hiện tại. Hãy làm mới hàng đợi."
        : action === "call" ? "Chưa gọi được người bệnh này. Hãy thử lại hoặc làm mới hàng đợi."
        : "Chưa xác nhận được kết quả. Hãy làm mới hàng đợi để kiểm tra.";
      setActionError({ id: item.id, message });
    }
    finally { setBusy(false); }
  }
  const waiting = items?.filter(item => item.status === "waiting") ?? [];
  const called = items?.filter(item => item.status === "called") ?? [];
  const done = items?.filter(item => item.status === "done") ?? [];
  const cancelled = items?.filter(item => item.status === "cancelled") ?? [];
  const other = items?.filter(item => !["waiting", "called", "done", "cancelled"].includes(item.status)) ?? [];
  const rows = (values: Admission[]) => values.map((item,index) => ({ id:item.id,ticket:String(index+1).padStart(2,"0"),name:item.patientName,
    meta:[item.birthYear ? `Sinh ${item.birthYear}` : "Năm sinh: Chưa rõ", item.referralId].join(" · "),since:item.status === "waiting" ? item.admittedAt : undefined,
    flags:<>
      <Badge tone={item.urgency === "routine" ? "neutral" : "warn"}>Phiếu: {{routine:"Thông thường",urgent:"Khẩn",emergency:"Cấp cứu"}[item.urgency]}</Badge>
      {item.status === "called" && <Button variant="secondary" disabled={busy} aria-label={`Đã khám xong: ${item.patientName}`} onClick={() => void update(item, "complete")}>Đã khám xong</Button>}
      {(item.status === "waiting" || item.status === "called") && <Button variant="ghost" disabled={busy} aria-label={`Hủy lượt: ${item.patientName}`}
        onClick={() => { setActionError(null); setReason(""); setCancelTarget(item); }}>Hủy lượt</Button>}
      {actionError?.id === item.id && cancelTarget?.id !== item.id && <span role="alert" className="basis-full text-sm text-danger">{actionError.message}</span>}
    </>,
    note:item.cancellationReason ? `Lý do hủy: ${item.cancellationReason}` : item.fromFacility,
  }));
  return <div className="space-y-6">
    <div className="flex flex-wrap gap-2"><Button onClick={onIntake}>Tiếp nhận người bệnh</Button><Button variant="secondary" onClick={() => setRefresh(value => value + 1)} disabled={busy}>Làm mới hàng đợi</Button></div>
    <p className="text-sm text-muted">Sắp theo mức khẩn ghi trên phiếu rồi thời gian tiếp nhận. Vị trí hiển thị không phải số vé cố định. Đã gọi vào khám không đồng nghĩa đã khám xong.</p>
    {error ? <AdmissionFailure error={error} /> : null}
    {busy && <p role="status">Đang cập nhật lượt tiếp nhận…</p>}
    {!items && !error && <Skeleton lines={5} />}
    {items?.length === 0 && <EmptyState title="Chưa có lượt tiếp nhận">Mở Tiếp nhận, tra cứu phiếu và xác nhận đúng người bệnh để đưa vào hàng đợi.</EmptyState>}
    {items && items.length > 0 && <>
      <Section title="Đang chờ gọi vào khám" count={waiting.length}>
        <fieldset disabled={busy} className="min-w-0">
          <QueueList label="Người bệnh đang chờ" items={rows(waiting)}
            onCall={row => { const item = waiting.find(value => value.id === row.id); if (item) void update(item, "call"); }} callLabel="Gọi vào khám" />
        </fieldset>
      </Section>
      <Section title="Đã gọi vào khám" count={called.length}><QueueList label="Người bệnh đã được gọi" items={rows(called)} onOpen={onExamine ? row => onExamine(row.id) : undefined} openLabel="Mở khám" /></Section>
      {done.length > 0 && <Section title="Đã khám xong" count={done.length}><QueueList label="Lượt đã khám xong" items={rows(done)} onOpen={onExamine ? row => onExamine(row.id) : undefined} openLabel="Mở hồ sơ" /></Section>}
      {cancelled.length > 0 && <Section title="Đã hủy lượt" count={cancelled.length}><QueueList label="Lượt đã hủy" items={rows(cancelled)} /></Section>}
      {other.length > 0 && <Section title="Cần kiểm tra trạng thái"><QueueList label="Lượt cần kiểm tra" items={rows(other)} /><p className="text-sm text-muted">Chưa đọc được trạng thái của các lượt này. Hãy làm mới hàng đợi hoặc liên hệ quản trị viên.</p></Section>}
    </>}
    <Dialog open={cancelTarget !== null} title="Xác nhận hủy lượt" onClose={() => { if (!busy) setCancelTarget(null); }}
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={() => setCancelTarget(null)}>Quay lại</Button>
        <Button variant="danger" loading={busy} disabled={reasonLength < 5 || reasonLength > 200}
          onClick={() => { if (cancelTarget) void update(cancelTarget, "cancel"); }}>Xác nhận hủy lượt</Button>
      </>}>
      {cancelTarget && <div className="space-y-3">
        <p>Hủy lượt của <strong>{cancelTarget.patientName}</strong> ({cancelTarget.referralId})? Chỉ hủy được khi chưa lưu ghi nhận khám.</p>
        <TextAreaField label="Lý do hủy" hint="Nhập từ 5 đến 200 ký tự." rows={3} required disabled={busy} value={reason} onChange={event => setReason(event.target.value)} />
        {actionError?.id === cancelTarget.id && <p role="alert" className="text-sm text-danger">{actionError.message}</p>}
      </div>}
    </Dialog>
    {capacity && <AlertBanner level="notice" title="Đã chạm giới hạn demo">Chỉ đọc tối đa 100 bản ghi; hệ thống chặn tiếp nhận mới để không bỏ sót dữ liệu phía sau giới hạn này.</AlertBanner>}
  </div>;
}
