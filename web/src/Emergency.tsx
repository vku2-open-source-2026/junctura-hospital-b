// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import {
  AlertBanner,
  Badge,
  Button,
  Dialog,
  EmergencyBar,
  EmptyState,
  ErrorState,
  PatientBanner,
  PermissionState,
  Section,
  SelectField,
  Skeleton,
  SourceBadge,
  StaleNotice,
  TextAreaField,
  TextField,
  formatDateTime,
} from "@junctura/health-ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  requestEmergency,
  endEmergency,
  emergencyHistory,
  getEmergencyDemo,
  type EmergencyCapability,
  type EmergencyInput,
  type EmergencyResult,
  type EmergencyHistoryResult,
} from "./api";
import type { OidcSettings } from "./auth";
import { SummaryDetails } from "./Examination";
const labels = {
  "pre-visit-summary": "Tóm tắt trước khám",
  "allergy-list": "Danh sách dị ứng",
};
const viewLimitMs = 5 * 60 * 1000;

function EmergencyReasonDialog({ open, patientLabel, onConfirm, onCancel }: {
  open: boolean;
  patientLabel: string;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) field.current?.querySelector("textarea")?.focus();
  }, [open, confirming]);

  function reset() {
    setConfirming(false);
    setReason("");
    setError(undefined);
  }
  function cancel() {
    reset();
    onCancel();
  }
  function next() {
    const justification = reason.replace(/\r?\n+/g, " ").trim();
    const length = [...justification].length;
    const message = length < 10 ? "Nhập lý do ít nhất 10 ký tự."
      : length > 500 ? "Lý do chỉ được dài tối đa 500 ký tự. Hãy rút ngắn lý do."
      : /[\u0000-\u001f\u007f\ud800-\udfff]/u.test(justification)
        ? "Lý do có ký tự không hợp lệ. Hãy nhập lại bằng văn bản thông thường."
        : undefined;
    if (message) {
      setError(message);
      field.current?.querySelector("textarea")?.focus();
      return;
    }
    if (confirming) {
      reset();
      onConfirm(justification);
    } else {
      setConfirming(true);
    }
  }
  return <Dialog open={open} onClose={cancel} title={confirming ? "Xác nhận truy cập khẩn cấp" : "Truy cập khẩn cấp"}
    footer={<>
      <Button variant="secondary" onClick={confirming ? () => setConfirming(false) : cancel}>{confirming ? "Quay lại" : "Huỷ"}</Button>
      <Button variant={confirming ? "danger" : "primary"} onClick={next}>{confirming ? "Xác nhận truy cập khẩn cấp" : "Tiếp tục"}</Button>
    </>}>
    <div className="space-y-3" ref={field}>
      <p>{confirming ? <>Bạn sắp truy cập hồ sơ của <strong>{patientLabel}</strong>. Lý do sẽ được ghi lại và người bệnh có thể xem.</>
        : "Chỉ dùng khi người bệnh đang nguy kịch và không thể xin đồng ý kịp thời."}</p>
      <TextAreaField label="Lý do truy cập khẩn cấp" hint="Nhập từ 10 đến 500 ký tự." required value={reason} error={error}
        onChange={event => { setReason(event.target.value); setError(undefined); }} />
    </div>
  </Dialog>;
}

export function EmergencyFailure({ error }: { error: unknown }) {
  const code = error instanceof ApiError ? error.code : "emergency_unavailable";
  if (
    code === "sign_in_required" ||
    code === "invalid_token" ||
    (error instanceof ApiError && error.status === 401)
  )
    return (
      <PermissionState title="Phiên đăng nhập đã hết hạn">
        Đăng nhập lại để tiếp tục.
      </PermissionState>
    );
  if (
    code === "summary_access_denied" ||
    code === "summary_capability_unavailable" ||
    code === "emergency_owner_required" ||
    (error instanceof ApiError && error.status === 403)
  )
    return (
      <PermissionState title="Chưa có quyền truy cập cấp cứu">
        Cấp cứu vẫn cần quyền Bệnh viện B và quyền xem dữ liệu từ trạm. Liên hệ
        quản trị viên; không thay đổi đồng thuận để vượt lỗi này.
      </PermissionState>
    );
  const message =
    code === "emergency_review_backlog"
      ? "Core đã chạm giới hạn 5 lần cấp cứu chưa hậu kiểm của Bệnh viện B. Quản trị viên cần rà soát trước khi tạo yêu cầu mới."
      : code === "invalid_emergency_access"
        ? "Đối chiếu mã người bệnh, chọn dữ liệu cần xem và kiểm tra lý do đã nhập (10–500 ký tự)."
        : code === "emergency_request_closed"
          ? "Yêu cầu đã kết thúc hoặc quá 5 phút. Kết thúc màn xem rồi xác nhận một yêu cầu mới nếu vẫn cần."
          : code === "emergency_request_conflict"
            ? "Mã yêu cầu đã gắn với nội dung khác. Không tự đổi người bệnh hoặc lý do để gửi lại cùng mã."
            : code === "emergency_capacity_reached"
              ? "Môi trường demo đã chạm giới hạn 100 yêu cầu. Liên hệ quản trị viên."
              : "Chưa xác nhận được kết quả. Yêu cầu có thể đã được ghi nhận. Kiểm tra lịch sử hoặc thử lại cùng yêu cầu, không bấm tạo liên tục.";
  return (
    <ErrorState title="Chưa hoàn tất truy cập cấp cứu">{message}</ErrorState>
  );
}
export function Emergency({
  settings,
  initialSubject,
  demoEnabled = false,
}: {
  settings: OidcSettings;
  initialSubject?: string | null;
  demoEnabled?: boolean;
}) {
  const [subject, setSubject] = useState(initialSubject ?? ""),
    [capability, setCapability] =
      useState<EmergencyCapability>("pre-visit-summary"),
    [identity, setIdentity] = useState(false),
    [dialog, setDialog] = useState(false),
    [active, setActive] = useState<EmergencyInput | null>(null),
    [value, setValue] = useState<(EmergencyResult & { hideAt: number }) | null>(null),
    [remainingSeconds, setRemainingSeconds] = useState(0),
    [subjectError, setSubjectError] = useState(false),
    [error, setError] = useState<unknown>(null),
    [busy, setBusy] = useState(false),
    [refresh, setRefresh] = useState(0),
    [demo, setDemo] = useState<{
      patientSubject: string;
      label: string;
    } | null>(null),
    [demoError, setDemoError] = useState(false),
    [notice, setNotice] = useState("");
  const pending = useRef<AbortController | null>(null),
    generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
      pending.current?.abort();
    },
    [],
  );
  useEffect(() => {
    const c = new AbortController();
    if (demoEnabled)
      getEmergencyDemo(settings, c.signal)
        .then((v) => {
          if (!c.signal.aborted) setDemo(v);
        })
        .catch(() => {
          if (!c.signal.aborted) setDemoError(true);
        });
    return () => c.abort();
  }, [settings.issuer, settings.clientId, demoEnabled]);
  useEffect(() => {
    if (!value) return;
    const remaining = () => Math.max(0, value.hideAt - Date.now());
    const countdown = setInterval(() => setRemainingSeconds(Math.ceil(remaining() / 1000)), 1000);
    const timer = setTimeout(
      () => {
        generation.current++;
        pending.current?.abort();
        setValue(null);
        setActive(null);
        setBusy(false);
        setIdentity(false);
        setNotice(
          "Đã đóng màn xem sau thời hạn 5 phút. Nhật ký và hậu kiểm của nền tảng vẫn được giữ.",
        );
        setRefresh((v) => v + 1);
      },
      remaining(),
    );
    return () => { clearTimeout(timer); clearInterval(countdown); };
  }, [value]);
  function prepare(event: FormEvent) {
    event.preventDefault();
    if (!identity) return;
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
        subject.trim().toLowerCase(),
      )
    ) {
      setSubjectError(true);
      return;
    }
    setError(null);
    setDialog(true);
  }
  async function perform(input: EmergencyInput) {
    pending.current?.abort();
    const c = new AbortController();
    pending.current = c;
    const current = ++generation.current;
    setActive(input);
    setValue(null);
    setError(null);
    setNotice("");
    setBusy(true);
    try {
      const result = await requestEmergency(settings, input, c.signal);
      if (!c.signal.aborted && generation.current === current) {
        const expiresAt = Date.parse(result.expiresAt);
        const now = Date.now();
        if (
          result.operationId !== input.operationId ||
          result.patientSubject !== input.patientSubject ||
          result.capability !== input.capability ||
          result.justification !== input.justification ||
          !Number.isFinite(expiresAt) ||
          expiresAt <= now
        )
          throw Error("context mismatch");
        const hideAt = Math.min(expiresAt, now + viewLimitMs);
        setRemainingSeconds(Math.ceil((hideAt - now) / 1000));
        setValue({ ...result, hideAt });
      }
    } catch (e) {
      if (!c.signal.aborted && generation.current === current) setError(e);
    } finally {
      if (!c.signal.aborted && generation.current === current) {
        setBusy(false);
        setRefresh((v) => v + 1);
      }
    }
  }
  function confirm(justification: string) {
    setDialog(false);
    void perform({
      operationId: crypto.randomUUID(),
      patientSubject: subject.trim().toLowerCase(),
      capability,
      justification,
      identityConfirmed: true,
      confirmed: true,
    });
  }
  async function end() {
    const input = active;
    generation.current++;
    pending.current?.abort();
    setActive(null);
    setValue(null);
    setBusy(false);
    setError(null);
    setIdentity(false);
    setNotice(
      "Đã xóa dữ liệu khỏi màn xem. Yêu cầu đã ghi nhận vẫn cần được hậu kiểm trên Core.",
    );
    if (input)
      try {
        await endEmergency(settings, input.operationId);
      } catch {
        setNotice(
          "Đã xóa dữ liệu khỏi màn xem nhưng chưa xác nhận đóng yêu cầu trên máy chủ. Yêu cầu cũ tự hết thời hạn sau 5 phút; nhật ký không bị xóa.",
        );
      }
    setRefresh((v) => v + 1);
  }
  return (
    <div className="space-y-6">
      {active && (
        <div className="sticky top-[var(--jh-topbar,0px)] z-30 bg-app">
          <div className="max-h-48 overflow-y-auto">
            <EmergencyBar
              reason={active.justification}
              onEnd={() => void end()}
            />
          </div>
          {value && <p role="timer" className="px-4 py-2 text-sm font-medium tabular-nums text-ink">
            Thời gian còn lại {Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, "0")}
          </p>}
          <PatientBanner
            name={
              value?.capability === "pre-visit-summary"
                ? value.summary.patientName
                : "Họ tên: Chưa rõ"
            }
            recordId={active.patientSubject}
            birthYear={
              value?.capability === "pre-visit-summary"
                ? value.summary.birthYear
                : null
            }
            sex={
              value?.capability === "pre-visit-summary"
                ? value.summary.sex
                : null
            }
            allergy={
              value
                ? {
                    state: value.summary.allergyState,
                    items: value.summary.allergies.map(
                      (v) =>
                        `${v.substance} · ${{ mild: "Nhẹ", moderate: "Vừa", severe: "Nặng" }[v.severity]} · ${v.reaction}`,
                    ),
                  }
                : {
                    state: "unavailable",
                    reason: "Chưa nhận được dữ liệu trong yêu cầu này.",
                  }
            }
          />
        </div>
      )}
      {!active && (
        <>
          <AlertBanner
            level="warning"
            title="Truy cập dữ liệu trong tình huống cấp cứu"
          >
            Chỉ dùng khi có lý do cấp cứu và không thể xin đồng thuận kịp thời.
            Người bệnh và đơn vị quản lý có thể xem lại lần truy cập. Đây không
            phải quy trình tiếp nhận chuyển tuyến hoặc kê đơn.
          </AlertBanner>
          {demoEnabled && (
            <Section title="Thử bằng dữ liệu giả lập">
              {demo ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSubject(demo.patientSubject);
                    setSubjectError(false);
                    setIdentity(false);
                    setError(null);
                  }}
                >
                  {demo.label}
                </Button>
              ) : demoError ? (
                <p>Chưa tải được ca mẫu. Kiểm tra kết nối và đăng nhập.</p>
              ) : (
                <Skeleton lines={1} />
              )}
            </Section>
          )}
          <Section
            title="Xác định người bệnh và dữ liệu cần xem"
            description="Không cần phiếu chuyển tuyến hoặc lượt đã vào hàng đợi. Đối chiếu mã với đúng người bệnh trước khi yêu cầu."
          >
            <form className="space-y-4" onSubmit={prepare}>
              <TextField
                label="Mã định danh Junctura của người bệnh"
                value={subject}
                required
                autoComplete="off"
                spellCheck={false}
                error={subjectError ? "Kiểm tra và nhập lại mã định danh Junctura do người bệnh cung cấp." : undefined}
                onChange={(e) => {
                  setSubject(e.target.value.trim());
                  setSubjectError(false);
                  setIdentity(false);
                  setError(null);
                }}
              />
              <SelectField
                label="Dữ liệu cần truy cập cấp cứu"
                value={capability}
                options={[
                  {
                    value: "pre-visit-summary",
                    label: labels["pre-visit-summary"],
                  },
                  { value: "allergy-list", label: labels["allergy-list"] },
                ]}
                onChange={(e) => {
                  setCapability(e.target.value as EmergencyCapability);
                  setError(null);
                }}
              />
              <label className="flex items-start gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={identity}
                  onChange={(e) => setIdentity(e.target.checked)}
                />
                Tôi đã đối chiếu mã với đúng người bệnh cần truy cập.
              </label>
              <Button type="submit" disabled={!identity || !subject.trim()}>
                Nhập lý do truy cập cấp cứu
              </Button>
            </form>
          </Section>
        </>
      )}
      <EmergencyReasonDialog
        open={dialog}
        patientLabel={`${subject.trim()} · ${labels[capability]}`}
        onConfirm={confirm}
        onCancel={() => setDialog(false)}
      />
      {notice && (
        <p role="status" className="text-sm text-muted">
          {notice}
        </p>
      )}
      {busy && <Skeleton lines={5} />}{" "}
      {error ? <EmergencyFailure error={error} /> : null}
      {active && !busy && !value && !!error && (
        <Button variant="secondary" onClick={() => void perform(active)}>
          Thử lại cùng yêu cầu
        </Button>
      )}
      {value && (
        <>
          <p className="text-sm text-muted">
            Dữ liệu cấp cứu chỉ hiển thị trong màn này, tối đa 5 phút cho yêu
            cầu hiện tại. Kết thúc hoặc chuyển mục sẽ bỏ nội dung đang xem;
            không xóa nhật ký hệ thống.
          </p>
          {value.capability === "pre-visit-summary" ? (
            <SummaryDetails
              value={{ ...value, admissionId: "", source: value.source }}
              admission={{
                patientName: value.summary.patientName,
                birthYear: value.summary.birthYear,
                sex: value.summary.sex,
              }}
              identityOrigin="clinic"
            />
          ) : (
            <Section title="Danh sách dị ứng từ trạm">
              <div className="flex flex-wrap gap-2">
                <SourceBadge source="Trạm y tế" />
                <StaleNotice
                  updatedAt={value.summary.updatedAt}
                  maxAgeDays={365}
                />
              </div>
              <p className="text-sm text-muted">
                Nhận lúc {formatDateTime(value.receivedAt)}. Năng lực này không
                trả họ tên, năm sinh hoặc giới.
              </p>
              {value.summary.allergies.some((v) => v.severity === "severe") && (
                <AlertBanner level="warning" title="Có dị ứng nặng đã ghi nhận">
                  {value.summary.allergies
                    .filter((v) => v.severity === "severe")
                    .map((v) => `${v.substance}: ${v.reaction}`)
                    .join("; ")}
                </AlertBanner>
              )}
              {value.summary.allergyState === "recorded" &&
              value.summary.allergies.length > 0 ? (
                <ul className="space-y-2 text-sm">
                  {value.summary.allergies.map((v, i) => (
                    <li
                      key={`${v.substance}-${i}`}
                      className="rounded-lg border border-line bg-surface px-4 py-2.5"
                    >
                      <span className="font-medium text-ink">
                        {v.substance}
                      </span>{" "}
                      ·{" "}
                      {{ mild: "Nhẹ", moderate: "Vừa", severe: "Nặng" }[
                        v.severity
                      ] ?? v.severity}{" "}
                      · {v.reaction}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-2">
                  {value.summary.allergyState === "none-known"
                    ? "Trạm ghi nhận người bệnh hiện chưa có dị ứng đã biết."
                    : "Trạm chưa ghi nhận thông tin dị ứng."}
                </p>
              )}
            </Section>
          )}
        </>
      )}
      <EmergencyHistory settings={settings} refresh={refresh} />
    </div>
  );
}
function EmergencyHistory({
  settings,
  refresh,
}: {
  settings: OidcSettings;
  refresh: number;
}) {
  const [value, setValue] = useState<EmergencyHistoryResult | null>(null),
    [error, setError] = useState<unknown>(null),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setError(null);
    setValue(null);
    emergencyHistory(settings, c.signal)
      .then((v) => {
        if (!c.signal.aborted) setValue(v);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(e);
      });
    return () => c.abort();
  }, [settings.issuer, settings.clientId, refresh, attempt]);
  const states: Record<string, string> = {
    accepted: "Hệ thống đã nhận",
    running: "Đang thực hiện",
    succeeded: "Đã trả dữ liệu",
    failed: "Thực hiện không thành công",
    timed_out: "Hết thời gian thực hiện",
    auth_required: "Cần kiểm tra quyền",
    outcome_unknown: "Chưa rõ kết quả",
    unavailable: "Đã gửi yêu cầu, phiên này chưa xem được kết quả",
    unlinked: "Chưa xác nhận đã gửi yêu cầu",
  };
  const reviews: Record<string, string> = {
    pending: "Chờ hậu kiểm",
    justified: "Đã hậu kiểm: có căn cứ",
    unjustified: "Đã hậu kiểm: không có căn cứ",
  };
  return (
    <Section
      title="Yêu cầu cấp cứu của Bệnh viện B"
      description="Danh sách yêu cầu và trạng thái thực hiện đối chiếu với nền tảng. Đây không thay thế nhật ký bảo vệ hoặc quyết định hậu kiểm."
    >
      <Button variant="secondary" onClick={() => setAttempt((v) => v + 1)}>
        Làm mới yêu cầu cấp cứu
      </Button>
      {error ? (
        <EmergencyFailure error={error} />
      ) : !value ? (
        <Skeleton lines={3} />
      ) : (
        <>
          <p className="text-sm text-muted">
            Hệ thống giới hạn 5 lần truy cập chưa hậu kiểm cho Bệnh viện B.{" "}
            {value.reviewVisibility === "administrator"
              ? "Kết quả hậu kiểm chỉ dành cho quản trị viên có quyền."
              : value.reviewVisibility === "unavailable"
                ? "Chưa đọc được kết quả hậu kiểm."
                : "Kết quả hậu kiểm dưới đây do nền tảng cung cấp."}
          </p>
          {value.items.length === 0 ? (
            <EmptyState title="Chưa có yêu cầu cấp cứu">
              Chỉ tạo yêu cầu khi có tình huống cấp cứu và đã đối chiếu người
              bệnh.
            </EmptyState>
          ) : (
            <ul className="space-y-4">
              {value.items.map((v) => (
                <li
                  key={v.operationId}
                  className="space-y-2 rounded-lg border border-line bg-surface p-4"
                >
                  <p className="font-semibold">
                    {labels[v.capability]} · {v.createdBy.displayName}
                  </p>
                  <p className="text-sm text-muted">
                    {formatDateTime(v.requestedAt)} · mã người bệnh{" "}
                    {v.patientSubject}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Badge>{states[v.state] ?? "Cần đối chiếu trạng thái"}</Badge>
                    <Badge>
                      {v.reviewState
                        ? (reviews[v.reviewState] ?? "Cần đối chiếu hậu kiểm")
                        : "Quản trị viên hậu kiểm"}
                    </Badge>
                    {v.endedAt && <Badge>Đã đóng yêu cầu tại Bệnh viện B</Badge>}
                  </div>
                  <p className="whitespace-pre-wrap break-words">
                    Lý do: {v.justification}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {value.atCapacity && (
            <AlertBanner level="notice" title="Đã chạm giới hạn demo">
              Không tạo yêu cầu mới khi đã có 100 bản ghi.
            </AlertBanner>
          )}
        </>
      )}
    </Section>
  );
}
