<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# API và hợp đồng Bệnh viện B

## API theo nghiệp vụ

Mở giao diện web tại `/`. Dùng các liên kết trong bảng để tra đường dẫn API, JSON, mã lỗi và ví dụ cho từng nghiệp vụ.

| Phạm vi | Tham chiếu |
| --- | --- |
| Khởi động, đăng nhập, tra phiếu, tiếp nhận và hàng đợi | [API hiện có](DEMO.md#api-hiện-có) |
| Khám | [Mở lượt khám, tải tóm tắt và lưu ghi nhận](DEMO.md#thử-phần-khám-với-an) |
| Đơn thuốc | [Danh sách đơn, mở căn cứ, kiểm tra dị ứng và phát hành](DEMO.md#provider-xác-minh-cho-pharmacy) |
| Cấp cứu | [Dữ liệu mẫu, lịch sử, mở và kết thúc truy cập](DEMO.md#thử-với-bình-giả-lập) |
| Chi phí | [Mở căn cứ, lập và xem hồ sơ chi phí](DEMO.md#chi-phí-và-xác-minh-cho-bảo-hiểm) |
| Provider Bệnh viện B | [Xác minh đơn cho Pharmacy](DEMO.md#provider-xác-minh-cho-pharmacy) · [Xác minh mã hồ sơ và số tiền cho Insurance](DEMO.md#chi-phí-và-xác-minh-cho-bảo-hiểm) |

Ai cũng có thể gọi `GET /health` và `GET /api/config`. Các API nghiệp vụ yêu cầu Bearer token hợp lệ của bác sĩ. Với POST nghiệp vụ, backend chỉ nhận `application/json` và từ chối yêu cầu có query string. Giới hạn cho phần thân yêu cầu là 4 KiB. Riêng khám và chi phí có giới hạn 16 KiB, còn kê đơn là 32 KiB. [Mã định tuyến và kiểm tra yêu cầu](../server/app.mjs)

## Tiếp nhận chuyển viện

`POST /api/referrals/lookup` nhận `patientSubject` và `referralId`. Với phiếu chuyển viện đến B, `bundle` là hồ sơ FHIR từ A, `allergies` là Bundle dị ứng từ Clinic và `transferHistory` là các chặng suy ra từ `ServiceRequest.basedOn`. Bác sĩ có thể tra lại phiếu đã nhận bằng cùng hai mã.

`POST /api/admissions` yêu cầu `transferReviewed: true` khi nhận phiếu chuyển viện. `POST /api/intake/decision` nhận `decision: "tra-lai"` cùng lý do, hoặc `decision: "chuyen-vien"` với `destination: "benh-vien-a"` và lý do `qua-tai` hay `nguoi-benh-yeu-cau`.

## Phân quyền và dữ liệu

- [Luồng đăng nhập](DEMO.md#build-từ-mã-nguồn) mô tả cách backend kiểm tra token và vai trò bác sĩ. Để xác minh chữ ký, backend lấy khóa qua JWKS. [Mã xác minh JWT](../server/jwt.mjs)
- [Ủy quyền bằng token exchange](DEMO.md#chuẩn-bị-core-và-health) mô tả phạm vi áp dụng cho bản ghi và lời gọi năng lực Clinic. [Đồng thuận khi chạy Suite](DEMO.md#điều-kiện-chạy-liên-thông-local)
- [Luồng truy cập cấp cứu](DEMO.md#truy-cập-dữ-liệu-cấp-cứu) cho biết khi nào có thể truy cập, màn hình giữ dữ liệu gì trong bộ nhớ và phiên xem kéo dài bao lâu. [Chỉ mục và hậu kiểm](DEMO.md#liên-kết-yêu-cầu-và-lịch-sử)
- [Mã provider HTTPS](../server/prescription-provider.mjs) xử lý việc đổi vé một lần và xác minh lời gọi từ Pharmacy hoặc Insurance.

## Hợp đồng liên thông

Bệnh viện B dùng `@junctura/server-client` để gọi Core và `@junctura/health-contracts` để kiểm tra dữ liệu. [Hợp đồng Health](https://github.com/vku2-open-source-2026/junctura-health/tree/main/contracts) · [OpenAPI năng lực DX-OS](https://github.com/vku2-open-source-2026/junctura-dxos/blob/main/docs/contracts/capability-api-v1.openapi.json) · [OpenAPI nền tảng DX-OS](https://github.com/vku2-open-source-2026/junctura-dxos/blob/main/docs/contracts/foundation-api.openapi.json)

## Giới hạn bản demo

Các luồng ghi được thiết kế để chạy với một tiến trình ghi. Mỗi nhóm nghiệp vụ có giới hạn 100 bản ghi. Khi chạy nhiều replica, Bệnh viện B chưa bảo đảm mỗi thao tác ghi chỉ xảy ra đúng một lần. [Giới hạn tiếp nhận](DEMO.md#tiếp-nhận-và-hàng-đợi) · [Giới hạn ghi nhận khám](DEMO.md#khám-và-ghi-nhận-tại-bệnh-viện)

Bệnh viện B chưa có màn hình **Lần chia sẻ dữ liệu**. Người bệnh dùng MyHealth hoặc `GET /v1/me/data-access` để xem lịch sử. Các mục sau giải thích giới hạn của từng nghiệp vụ. [Năng lực](DEMO.md#năng-lực-còn-lại) · [Khám](DEMO.md#khám-và-ghi-nhận-tại-bệnh-viện) · [Kê đơn](DEMO.md#kê-đơn-và-xác-minh-đơn) · [Chi phí](DEMO.md#chi-phí-và-xác-minh-cho-bảo-hiểm)
