<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

<div align="center">

<img src="docs/assets/logo.svg" alt="Junctura" width="88" height="88">

# Bệnh viện B

Bệnh viện B là ứng dụng dành cho bệnh viện trong Junctura Health. Bác sĩ dùng Bệnh viện B để xác minh phiếu chuyển tuyến từ Clinic, điều phối lượt khám, kê đơn và lập hồ sơ chi phí cho bảo hiểm. Ứng dụng kiểm tra dị ứng trước khi phát hành đơn.

[![Checks](https://github.com/vku2-open-source-2026/junctura-hospital-b/actions/workflows/ci.yml/badge.svg)](https://github.com/vku2-open-source-2026/junctura-hospital-b/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![REUSE compliant](https://img.shields.io/badge/REUSE-compliant-18877A.svg)](REUSE.toml)
![Node.js 24](https://img.shields.io/badge/Node.js-24-5FA04E.svg)

[Tổng quan](#tổng-quan) · [Giao diện](#giao-diện) · [Kiến trúc](#kiến-trúc) · [Bắt đầu nhanh](#bắt-đầu-nhanh) · [Tài liệu](#tài-liệu) · [Đóng góp](#đóng-góp)

</div>

---

## Tổng quan

Khi người bệnh được chuyển từ phòng khám, bác sĩ cần đối chiếu phiếu chuyển tuyến và xem lượt nào đang chờ. Bệnh viện B tra phiếu qua DX-OS và đưa lượt đã xác nhận vào hàng đợi. Ứng dụng lưu ghi nhận của bác sĩ để dùng lại khi kê đơn hoặc lập hồ sơ chi phí.

Bệnh viện B (`benh-vien-b`) dùng chung bộ giao diện với Bệnh viện A. Khi nhận người bệnh chuyển từ A, B hiển thị hồ sơ `transfer-summary` cạnh dị ứng `allergy-list` từ Clinic. Bác sĩ xác nhận đã đối chiếu trước khi bấm **Nhận**. Mục **Lịch sử chuyển viện** lần theo `ServiceRequest.basedOn`. Bệnh viện A có bảng tải và gợi ý chuyển viện theo ngưỡng. Bác sĩ vẫn có thể **Trả lại** kèm lý do hoặc **Chuyển viện** về A vì quá tải hoặc theo yêu cầu của người bệnh.

Bản demo 0.6.0 dùng dữ liệu giả lập cho các bước tiếp nhận, khám, kê đơn, lập hồ sơ chi phí và truy cập dữ liệu khi cấp cứu. Phạm vi demo không bao gồm phát thuốc, quản lý điều trị cấp cứu, giám định và chi trả bảo hiểm.

| Ai dùng | Làm được gì |
| --- | --- |
| Bác sĩ bệnh viện | Tiếp nhận, gọi vào khám, lưu ghi nhận, kê đơn, lập hồ sơ chi phí và yêu cầu xem dữ liệu cấp cứu. |
| Người bệnh | Cấp đồng thuận cho Bệnh viện B và xem lịch sử truy cập qua MyHealth. |
| Pharmacy | Xác minh đơn do Bệnh viện B phát hành qua DX-OS. |
| Insurance | Đối chiếu mã hồ sơ chi phí và số tiền qua DX-OS. |

### Vị trí trong Junctura

Bệnh viện B thuộc Tầng 3 của Junctura Health và dùng giao diện, hợp đồng chung của Health. DX-OS (Core) ở Tầng 1 xử lý các lời gọi liên thông.

| Tầng | Gọi tới | Được gọi bởi |
| --- | --- | --- |
| Tầng 3, Junctura Health | DX-OS (Core, Tầng 1) để lưu bản ghi, chạy quy trình và gọi năng lực Clinic. | Pharmacy và Insurance gọi provider Bệnh viện B qua DX-OS. |

## Giao diện

Các ảnh dưới đây chụp từ bản demo dùng dữ liệu giả lập.

Màn **Tiếp nhận** hỗ trợ cả phiếu chuyển tuyến từ Clinic và phiếu chuyển viện từ A. Hàng đợi, khám và kê đơn dùng bộ giao diện chung của Junctura Health.

## Điểm nổi bật

- Bác sĩ tra phiếu Clinic theo mã người bệnh và mã phiếu. Khi bác sĩ xác nhận tiếp nhận, Bệnh viện B kiểm tra lại đồng thuận.
- Hàng đợi chạy theo quy trình BPMN. Bác sĩ có thể hủy lượt đủ điều kiện và ghi lý do hủy.
- Bác sĩ có thể yêu cầu tải bản tóm tắt trước khám. Ghi nhận đã lưu vẫn dùng được để kê đơn hoặc lập hồ sơ chi phí sau khi lượt khám kết thúc.
- Bệnh viện B kiểm tra dị ứng trước khi phát hành đơn. Pharmacy xác minh đơn qua năng lực `prescription-verify`.
- Khi cấp cứu, bác sĩ có thể mở bản tóm tắt trước khám hoặc danh sách dị ứng sau khi ghi lý do và xác nhận qua hai bước. Core ghi lại lần truy cập để hậu kiểm.
- Bệnh viện B tính tổng chi phí trên server. Insurance đối chiếu qua năng lực `claim-verify`.

## Kiến trúc

```mermaid
flowchart LR
    Web["Trình duyệt bác sĩ"] --> Bệnh viện B["Bệnh viện B"]
    Web -->|OIDC với PKCE| Core["DX-OS Core"]
    Bệnh viện B -->|Bản ghi, BPMN và gọi năng lực| Core
    Core -->|HTTPS| Clinic["Provider Clinic"]
    Pharmacy["Pharmacy"] -->|Xác minh đơn| Core
    Insurance["Insurance"] -->|Xác minh chi phí| Core
    Core -->|HTTPS với vé một lần| Provider["Provider Bệnh viện B"]
    Provider -->|Đổi vé và đọc bản ghi| Core
```

Bệnh viện B cung cấp giao diện và API nghiệp vụ. Core lưu bản ghi riêng của ứng dụng và chạy quy trình hàng đợi bằng BPMN. Các ứng dụng trao đổi dữ liệu theo hợp đồng Health.

Bác sĩ đăng nhập và tra phiếu từ Clinic qua Core. Sau khi đối chiếu phiếu, bác sĩ xác nhận tiếp nhận rồi gọi người bệnh vào khám. Trước khi kết thúc lượt khám, bác sĩ lưu ghi nhận.

- Backend xác minh token OIDC và kiểm tra vai trò `physician` trong danh mục Health.
- Core giới hạn quyền truy cập bản ghi của bác sĩ theo đơn vị. Khi đọc dữ liệu từ Clinic, Bệnh viện B dùng quyền ứng dụng và đồng thuận theo mục đích.
- Khi bác sĩ truy cập dữ liệu cấp cứu, Core kiểm tra quyền và ghi nhật ký để hậu kiểm. Provider dùng vé một lần để xác minh đơn và chi phí. [Chi tiết API và phân quyền](docs/API.md)

Công nghệ chính gồm Node.js 24, React, TypeScript, Vite, Tailwind CSS và BPMN trên DX-OS.

## Bắt đầu nhanh

Bạn cần Node.js 24 và npm. Trước khi chạy Bệnh viện B, hãy khởi động Junctura DX-OS (Core) 0.6.0 và chuẩn bị tài khoản, đơn vị cùng dữ liệu giả lập theo [hướng dẫn Suite 0.6.0](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md) và [demo Health](https://github.com/vku2-open-source-2026/junctura-health/blob/main/demo/README.md).

1. Trong thư mục Bệnh viện B, cài phụ thuộc backend và web từ lockfile.

   ```bash
   npm ci
   npm run web:install
   ```

2. Build giao diện. Kết quả nằm trong `web/dist`.

   ```bash
   npm run build
   ```

3. Khởi động server rồi mở <http://localhost:5186>. Đăng nhập bằng tài khoản demo `bacsi.benhvienb` để vào màn hình **Hàng đợi**. Demo Health tạo mật khẩu trong file `.junctura/demo/accounts.env` của Health.

   ```bash
   npm start
   ```

Chạy bộ kiểm thử backend từ gốc repo.

```bash
npm test
```

Bộ kiểm thử backend dùng dữ liệu giả lập trong repo và ví dụ FHIR từ gói hợp đồng.

[Cấu hình checkout, chế độ phát triển và Compose](docs/CONFIGURATION.md) · [Chuẩn bị provider Clinic và dữ liệu liên thông](docs/DEMO.md#điều-kiện-chạy-liên-thông-local)

## Cấu trúc thư mục

```text
.                   # Repo Bệnh viện B
├── docs/           # Hướng dẫn, API, cấu hình và kiểm thử
├── scripts/        # Kiểm tra repo và trợ giúp vận hành demo
├── server/         # Backend HTTP, nghiệp vụ và provider HTTPS
├── tests/          # Kiểm thử backend và kiểm tra tích hợp tĩnh
├── web/            # Ứng dụng React
└── workflows/      # Định nghĩa BPMN tiếp nhận
```

## Tài liệu

| Tài liệu | Nội dung |
| --- | --- |
| [Cấu hình và vận hành](docs/CONFIGURATION.md) | Biến môi trường, cách chạy và thiết lập provider. |
| [API và hợp đồng](docs/API.md) | API Bệnh viện B theo nghiệp vụ, mô hình phân quyền và hợp đồng liên thông. |
| [Kiểm thử](docs/TESTING.md) | Phạm vi kiểm tra backend, web, build và liên thông. |
| [Hướng dẫn chạy thử](docs/DEMO.md) | Kịch bản tra phiếu, tiếp nhận, khám, kê đơn, cấp cứu và chi phí với dữ liệu giả lập. |
| [Junctura Suite](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md) | Phiên bản từng thành phần và cách thiết lập cả bộ. |
| [Demo Junctura Health](https://github.com/vku2-open-source-2026/junctura-health/blob/main/demo/README.md) | Tài khoản, dữ liệu giả lập, OIDC và provider trong Suite. |
| [Năng lực DX-OS](https://github.com/vku2-open-source-2026/junctura-dxos/blob/main/docs/CAPABILITIES.md) | C4A, PKI, grant, đồng thuận và hậu kiểm. |
| [Lịch sử thay đổi](CHANGELOG.md) | Các thay đổi theo phiên bản. |
| [Giấy phép phụ thuộc](THIRD-PARTY.md) | Nguồn gốc mã dùng lại, giấy phép thư viện và font. |

## Đóng góp

Mở [issue trên repo Bệnh viện B](https://github.com/vku2-open-source-2026/junctura-hospital-b/issues) trước khi bắt đầu thay đổi.
Chạy các kiểm tra và gửi pull request theo [hướng dẫn đóng góp](CONTRIBUTING.md).
Xem [quy tắc ứng xử](CODE_OF_CONDUCT.md) và [chính sách bảo mật](SECURITY.md) để biết cách gửi báo cáo riêng.

## Giấy phép

Apache-2.0. [LICENSE](LICENSE) · [NOTICE](NOTICE)
