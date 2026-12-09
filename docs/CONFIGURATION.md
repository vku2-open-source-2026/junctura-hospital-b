<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# Cấu hình và vận hành Bệnh viện B

## Chuẩn bị môi trường

Chọn phiên bản Bệnh viện B và DX-OS theo manifest của Suite. Đặt hai checkout `junctura-health` và `junctura-dxos` cạnh checkout Bệnh viện B, hoặc cấu hình đường dẫn đến từng checkout. Nếu chạy Core, Bệnh viện B hoặc provider trong container, bạn cần Docker và Docker Compose. [Phiên bản và kiểm checksum bản phát hành](DEMO.md#bắt-đầu-theo-vai)

Làm theo hướng dẫn chạy thử để chuẩn bị tài khoản, đơn vị và dữ liệu giả lập. Các luồng chuyển tuyến, khám, kê đơn và cấp cứu cần C4A. Provider HTTPS của Clinic cũng phải hoạt động để chạy các luồng này. Để dùng hàng đợi, hãy đăng định nghĩa BPMN bằng phiên quản trị tenant rồi gắn policy cho đơn vị. [Chuẩn bị Core và Health](DEMO.md#chuẩn-bị-core-và-health) · [Điều kiện liên thông](DEMO.md#điều-kiện-chạy-liên-thông-local) · [Đăng BPMN và chuẩn bị tiếp nhận](DEMO.md#chuẩn-bị-quy-trình-và-thử-dễ-hiểu)

## Biến môi trường

Tra các biến của Health, OIDC và HTTP trong bảng cấu hình của hướng dẫn chạy thử. Hướng dẫn này cũng giải thích thứ tự ưu tiên và cách nạp tệp cục bộ khi chạy trực tiếp bằng Node. Khi khởi động, Bệnh viện B yêu cầu issuer và client web. Issuer phải dùng HTTPS hoặc HTTP loopback. Đặt `JUNCTURA_APP_ID` để dùng tính năng tiếp nhận, cấp cứu và cấu hình provider. Để bật liên kết đến nguồn gốc bản ghi, đặt thêm `JUNCTURA_CONSOLE_URL`. Nếu đặt cả hai biến cổng, Bệnh viện B ưu tiên `HOSPITAL_B_PORT` hơn `WEB_PORT`. [Bảng cấu hình cơ bản](DEMO.md#cấu-hình) · [Mẫu cấu hình](../.env.example) · [Mã nạp cấu hình](../server/config.mjs)

| Biến | Khi dùng | Mặc định hoặc nguồn giá trị |
| --- | --- | --- |
| `JUNCTURA_URL`, `JUNCTURA_APP_CLIENT_ID`, `JUNCTURA_APP_CLIENT_SECRET` | Cần đủ cả ba để gọi Core. Client và secret chỉ dùng ở backend. | Cấu hình demo do Health tạo. |
| `JUNCTURA_REFERRAL_PROVIDER_APP_ID` | Xác định provider Clinic cho phiếu chuyển tuyến, tóm tắt trước khám và dị ứng. | ID trong cấu hình demo Clinic nếu có. |
| `JUNCTURA_INSURANCE_APP_ID` | Xác định bên gọi hợp lệ cho `claim-verify`. | ID trong cấu hình demo Insurance nếu có. |
| `JUNCTURA_UNIT` | Đơn vị dùng cho phân quyền bản ghi và đồng thuận. | `benh-vien-b` |
| `JUNCTURA_HOSPITAL_B_PEER_APP_ID` | ID ứng dụng Core của Bệnh viện A. B gọi `transfer-summary` của A và cấp quyền gọi chiều ngược lại. | Cấu hình khi dùng chuyển viện. |
| `HOSPITAL_B_DEMO` | Đặt `true` để bật lựa chọn điền mẫu sau đăng nhập. | Tắt. |
| `HOSPITAL_B_API` | Đích proxy `/api` khi chạy Vite. | `http://127.0.0.1:5196`. |
| `JUNCTURA_DXOS_DIR` | Checkout Core cho helper vận hành và kiểm thử live. | `../junctura-dxos`. |

Dùng `JUNCTURA_PHARMACY_APP_ID` để cấu hình xác minh cho Pharmacy. Khi bật provider HTTPS, hãy khai báo cả đường dẫn đến chứng chỉ và đường dẫn đến khóa TLS. [Biến cấu hình và giá trị mặc định của provider](DEMO.md#provider-xác-minh-cho-pharmacy)

### Liên thông FHIR tại Bệnh viện B

Đăng ký riêng ứng dụng `health-hospital-b`, client `health-hospital-b-web` và đơn vị `benh-vien-b`. Cấp quyền cho nhóm tiếp nhận của B trong BPMN dùng chung `junctura_chuyen_tuyen`, với bước `tiep-nhan-b` và `chuyen-vien-b`. Workflow hàng đợi của B dùng `junctura_hospital_b_intake_v1` và nhóm `hospital-b-physicians`.

Công bố hợp đồng 3.0.0 cho `referral-summary` và `allergy-list` tại Clinic, `transfer-summary` ở hai bệnh viện và `prescription-verify`, `prescription-dispensed` tại B. Cấp grant và đồng thuận theo đơn vị. Lịch sử theo các liên kết `ServiceRequest.basedOn` và đọc phiếu gốc trong BPMN. Nếu BPMN chỉ mang ID phiếu gốc, B đọc qua `referral-summary` của Clinic. Core ghi thao tác xác nhận khi bác sĩ hoàn tất bước Nhận, với ID phiếu trong biến `reviewedTransferId`.

Cấp quyền đọc/ghi kho của B trong Core, gồm `hospital_b_fhir_transfers` cho hồ sơ chuyển viện và `hospital_b_fhir_dispenses` cho thông báo phát thuốc. QR chứa hai ID theo thứ tự `medicationRequestId|hospitalId`.

### Biến của Compose

| Biến | Tác dụng | Mặc định |
| --- | --- | --- |
| `HOSPITAL_B_PORT`, `HOSPITAL_B_ENV_FILE` | Cổng host và tệp cấu hình cục bộ mà Compose nạp nếu có. | `5186`, `.env`. |
| `JUNCTURA_URL_INTERNAL` | Giá trị Compose đặt cho `JUNCTURA_URL` trong container web. | `http://host.docker.internal:8080`. |
| `JUNCTURA_EDGE_NETWORK`, `JUNCTURA_PROVIDERS_NETWORK` | Mạng Core và mạng provider cho Compose provider demo. | `junctura_edge`, `junctura_providers`. |

## Cách chạy

Bản build tĩnh, Vite và Compose mặc định dùng chung cổng web `5186`. Trước khi chuyển cách chạy, hãy dừng tiến trình đang dùng cổng đó. Vite chuyển các yêu cầu API sang backend dùng khi phát triển. Theo cấu hình mặc định, Compose phục vụ web và API. Provider HTTPS chạy riêng tại `https://hospital-b.provider.internal:8447` trong mạng nội bộ. [Lệnh chạy Vite và Compose](DEMO.md#build-từ-mã-nguồn) · [Bật và dừng provider HTTPS](DEMO.md#provider-xác-minh-cho-pharmacy)

- Backend chạy trên Node.js 24, dùng ES modules và phục vụ API cùng web tĩnh qua `node:http`. Phần web dùng React, TypeScript, Vite, Tailwind CSS và các thành phần của `@junctura/health-ui`. [Phụ thuộc backend](../package.json) · [Phụ thuộc web](../web/package.json)
- Quy trình build image có nhiều giai đoạn. Container chạy với tài khoản `node`. [Dockerfile](../Dockerfile) · [Compose web](../compose.yaml) · [Compose provider](../compose.provider-demo.yaml)
- Chạy `npm run demo:start` để bật tính năng điền mẫu. Xem cách chuẩn bị và thu hồi đồng thuận mẫu trong hướng dẫn tiếp nhận. [Chạy demo tiếp nhận](DEMO.md#chuẩn-bị-quy-trình-và-thử-dễ-hiểu)
