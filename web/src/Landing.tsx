// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { AlertBanner, Badge, LandingPage, PreviewFrame, StatStrip } from "@junctura/health-ui";
import { ClipboardList, ShieldCheck, Stethoscope } from "lucide-react";

/** A small, fictional picture of the queue screen (no real patient data). */
const HeroPicture = () => (
  <PreviewFrame label="Minh hoạ màn hình Hôm nay của Bệnh viện B" title="Bệnh viện B · Hôm nay">
    <div className="space-y-3">
      <StatStrip items={[
        { label: "Chờ tiếp nhận", value: 3, tone: "warn" }, { label: "Đang chờ khám", value: 7 },
        { label: "Đơn chờ xác minh", value: 2 }, { label: "Hồ sơ chi phí", value: 4 },
      ]} />
      <AlertBanner level="warning" title="1 phiếu chuyển tuyến mới từ trạm y tế">Tóm tắt hồ sơ và dị ứng đã sẵn sàng trước khi khám.</AlertBanner>
      <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-sm">
        <span className="font-medium">Trần Thị Bình</span><Badge tone="warn">Chờ tiếp nhận</Badge>
      </div>
    </div>
  </PreviewFrame>
);

const SOURCE = "https://github.com/vku2-open-source-2026/junctura-hospital-b";

export function Landing({ onSignIn }: { onSignIn: () => void }) {
  return <LandingPage product="Bệnh viện B" badge="Bệnh viện"
    headline="Kết nối thông tin, tiếp nối chăm sóc"
    lead="Tiếp nhận người bệnh chuyển từ trạm y tế, xem tóm tắt hồ sơ và dị ứng trước khi khám, ghi nhận khám, kê đơn và lập hồ sơ chi phí cho bảo hiểm."
    note="Dữ liệu trong bản demo là dữ liệu giả lập."
    onSignIn={onSignIn}
    hero={<HeroPicture />}
    benefits={{ title: "Một ca khám có đủ thông tin", items: [
      { icon: <ClipboardList className="size-5" />, title: "Tiếp nhận có nguồn", text: "Phiếu chuyển tuyến ghi rõ trạm gửi và ngày lập, không phải hỏi lại người bệnh." },
      { icon: <Stethoscope className="size-5" />, title: "Thấy rõ dị ứng", text: "Phân biệt chưa ghi nhận, không được xem và dị ứng đã xác nhận trước khi kê đơn." },
      { icon: <ShieldCheck className="size-5" />, title: "Trao đổi có kiểm soát", text: "Chỉ xem dữ liệu của trạm khi người bệnh đồng ý. Mỗi lần xem đều được ghi lại." },
    ] }}
    steps={{ title: "Một ca khám trong ba bước", items: [
      { title: "Tiếp nhận", text: "Mở phiếu chuyển tuyến, xác nhận người bệnh và đưa vào hàng đợi." },
      { title: "Khám và kê đơn", text: "Xem tóm tắt từ trạm, ghi nhận khám, kê đơn có kiểm tra dị ứng." },
      { title: "Lập hồ sơ chi phí", text: "Gửi hồ sơ chi phí tối thiểu để bảo hiểm đối chiếu." },
    ] }}
    audiences={{ title: "Dành cho bác sĩ bệnh viện", items: [
      { title: "Bác sĩ", text: "Tiếp nhận người bệnh, theo dõi hàng đợi và xem nguồn thông tin trong ca khám." },
    ] }}
    trust={{ title: "Riêng tư là mặc định", items: [
      { title: "Đăng nhập qua Junctura", text: "Mật khẩu chỉ nhập trên trang của Junctura, Bệnh viện B không lưu mật khẩu." },
      { title: "Không gọi thẳng ứng dụng khác", text: "Mọi trao đổi với trạm y tế, nhà thuốc và bảo hiểm đi qua Junctura." },
      { title: "Mã nguồn mở", text: "Giấy phép Apache-2.0, kiểm tra được từng dòng." },
    ] }}
    faq={{ title: "Câu hỏi thường gặp", items: [
      { q: "Bản này đã dùng để khám bệnh thật chưa?", a: "Chưa. Đây là bản demo với dữ liệu giả lập, không dùng để điều trị thực tế." },
      { q: "Ai có thể sử dụng Bệnh viện B?", a: "Bệnh viện B chỉ dành cho tài khoản bác sĩ của bệnh viện đã được cấp quyền trên Junctura." },
    ] }}
    cta={{ title: "Sẵn sàng cho ca khám hôm nay?", lead: "Đăng nhập bằng tài khoản Junctura dành cho bác sĩ của bệnh viện." }}
    footer={{ links: [{ label: "Mã nguồn", href: SOURCE }, { label: "Báo lỗi", href: `${SOURCE}/issues` }] }} />;
}
