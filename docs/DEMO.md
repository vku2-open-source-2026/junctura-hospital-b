<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# Hướng dẫn chạy thử Bệnh viện B

> Các kịch bản chạy thử được chia theo issue. Chỉ dùng dữ liệu giả lập. Xem cấu hình và yêu cầu của phiên bản hiện tại trong [README](../README.md).

Bệnh viện B là ứng dụng bệnh viện của [Junctura Health](https://github.com/vku2-open-source-2026/junctura-health). Ứng dụng dùng dịch vụ lõi [Junctura DX-OS](https://github.com/vku2-open-source-2026/junctura-dxos).

**Trạng thái:** demo. Bệnh viện B hỗ trợ đăng nhập và phân quyền bác sĩ. Bác sĩ có thể tra phiếu chuyển tuyến và xác nhận tiếp nhận để đưa người bệnh vào hàng đợi. Bệnh viện B dùng dữ liệu và BPMN của Core cho luồng này. Bác sĩ có thể gọi người bệnh vào khám, xem tóm tắt trước khám và lưu ghi nhận khám. Bệnh viện B kiểm tra dị ứng khi kê đơn và cung cấp provider xác minh đơn. Khi truy cập dữ liệu cấp cứu, bác sĩ nhập lý do để Core hậu kiểm. Bệnh viện B cũng lưu hồ sơ chi phí và cung cấp `claim-verify` cho Insurance.

## Bắt đầu theo vai

Bác sĩ vào **Tiếp nhận người bệnh**, nhập mã người bệnh và mã phiếu từ Clinic rồi đối chiếu thông tin trước khi xác nhận. Bệnh viện B tra phiếu bằng `referral-summary` qua DX-OS khi có đồng thuận phù hợp.

Bệnh viện B lưu hồ sơ chi phí và cung cấp `claim-verify` để Insurance đối chiếu dữ liệu. Việc giám định và thanh toán nằm ngoài phạm vi xác minh.

Chọn phiên bản của app trong [manifest Suite](https://github.com/vku2-open-source-2026/junctura-health/blob/main/suite.json). Tải archive mã nguồn và file `.sha256` từ [Releases](https://github.com/vku2-open-source-2026/junctura-hospital-b/releases). Dùng `sha256sum -c` với file checksum để kiểm tra trước khi giải nén. Chạy các lệnh cài và build bên dưới trong thư mục đã giải nén. Sau đó, làm theo [hướng dẫn Suite](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md) để chuẩn bị Core và dữ liệu giả lập.

## Yêu cầu

> Bệnh viện B và DX-OS dùng phiên bản `0.6.0` theo [manifest Suite 0.6.0](https://github.com/vku2-open-source-2026/junctura-health/blob/main/suite.json).

Cần Node.js 24 và Git. Dùng Docker/Compose để chạy Core hoặc Bệnh viện B. Đặt Bệnh viện B cạnh junctura-health và junctura-dxos. Để thử chuyển tuyến, cần chạy provider Clinic. Giao diện Clinic có thể để tắt.

## Chuẩn bị Core và Health

Giữ Core đang chạy. Nếu chưa cấu hình Health, vào junctura-health và chạy `npm run demo:setup` theo demo/README.md của repo đó. Cấu hình cho Bệnh viện B cần ứng dụng `health-hospital-b`, client web `health-hospital-b-web` và tài khoản bác sĩ `bacsi.benhvienb`.

Bệnh viện B tự đọc `../junctura-health/.junctura/demo/junctura-hospital-b.env`. Lấy mật khẩu tài khoản demo trong `../junctura-health/.junctura/demo/accounts.env`. Tài khoản demo tách riêng với tài khoản admin của Core. Đừng commit hoặc đưa các file này ra frontend.

Bệnh viện B đổi token đăng nhập qua `POST /v1/token-exchange` để lấy bearer ủy quyền gọi Core thay mặt bác sĩ. Bản ghi mới có `resource_unit` của đơn vị đang chọn. Với `referral-summary`, `pre-visit-summary` và `allergy-list`, app dùng bearer backend ở phạm vi toàn ứng dụng và đồng thuận người bệnh đã cấp cho Bệnh viện B. App kiểm tra bác sĩ đã đăng nhập trước mỗi lần gọi. Nhật ký Core ghi service account của Bệnh viện B.

Để gọi theo đơn vị, cần mã định danh chuẩn (`dataSubjectKind: canonical`) và đồng thuận cấp cho đơn vị nhận. Demo chưa cấu hình hai phần này. Theo hợp đồng 0.3, client và tenant cấp token đăng nhập phải trùng với client và tenant trong enrollment của app. Để helper tạo đồng thuận theo đơn vị nhận (`recipientUnit` thay cho `consumerAppId` cũ), đăng ký `deploymentUnits` cho app, gán assignment trong đơn vị cho người dùng và đặt `JUNCTURA_UNIT` trong env Bệnh viện B. Với hai helper demo Pharmacy và Insurance, đặt biến trong env tương ứng.

## Build từ mã nguồn

```powershell
npm ci
npm run web:install
npm run build
npm start
```

Mở **http://localhost:5186**. Đăng ký origin này cho client PKCE của Bệnh viện B. Đăng nhập qua Junctura. Máy chủ kiểm tra chữ ký, issuer, client và thời hạn token, rồi kiểm tra subject/username có vai trò physician trong danh mục Health.

Khi phát triển, chạy mỗi lệnh trong một terminal riêng.

```powershell
npm run dev:server
```

```powershell
npm run dev
```

Vite dùng cổng 5186 và chuyển tiếp request API đến backend ở cổng 5196. Nhấn Ctrl+C để dừng.

**Chạy bằng Docker.** Cài Docker và chạy Junctura DX-OS 0.6.0 trên máy bằng `npm run local:up` theo [manifest Suite](https://github.com/vku2-open-source-2026/junctura-health/blob/main/suite.json). Sau khi chạy `demo:setup` trong junctura-health, chạy lệnh dưới đây.

```sh
docker compose up --build
```

Mở <http://localhost:5186>. [`compose.yaml`](../compose.yaml) build image từ [`Dockerfile`](../Dockerfile) qua nhiều giai đoạn. Container chạy bằng user thường, không dùng root. Compose mount thư mục junctura-health ở chế độ chỉ đọc và kết nối với DX-OS trên máy qua `host.docker.internal`. Mọi bản ghi nằm trên Junctura DX-OS nên cấu hình này không cần volume dữ liệu. Cổng chỉ mở trên loopback. Compose đọc `.env` cục bộ nếu có (xem [`.env.example`](../.env.example)). Nếu checkout Health nằm ở chỗ khác, đặt `JUNCTURA_HEALTH_DIR`. Đừng đặt secret trong compose.

Cấu hình Docker mặc định tắt provider HTTPS (`prescription-verify`, `claim-verify`). Khi cần chạy provider local, giữ nguyên [`compose.provider-demo.yaml`](../compose.provider-demo.yaml) và dùng các lệnh `demo:provider:*` ở [mục provider](#provider-xác-minh-cho-pharmacy). Chuẩn bị chứng chỉ TLS theo tài liệu DX-OS. Luồng cấp cứu (`pre-visit-summary`, `allergy-list`) gọi provider Clinic qua Core như mô tả bên dưới, nên cần chạy provider HTTPS của Clinic ngoài container Bệnh viện B.

## Cấu hình

| Biến | Mục đích |
| --- | --- |
| JUNCTURA_HEALTH_DIR | Repo Health; mặc định ../junctura-health |
| JUNCTURA_HOSPITAL_B_ENV | File env ứng dụng do Health tạo |
| JUNCTURA_ISSUER | Issuer OIDC công khai |
| JUNCTURA_WEB_CLIENT_ID | Client web PKCE; health-hospital-b-web |
| JUNCTURA_CONSOLE_URL | URL công khai của console Junctura, tùy chọn |
| JUNCTURA_APP_ID | UUID ứng dụng Bệnh viện B trong Junctura, tùy chọn |
| JUNCTURA_ISSUER_INTERNAL | Tùy chọn địa chỉ lấy JWKS nội bộ; vẫn kiểm tra issuer công khai |
| HOSPITAL_B_PORT / WEB_PORT | Cổng HTTP; mặc định 5186 |
| HOST | Địa chỉ lắng nghe; mặc định 127.0.0.1 |
| HOSPITAL_B_STATIC_DIR | Thư mục build; mặc định web/dist |
| JUNCTURA_UNIT | Tùy chọn: đơn vị dùng cho helper demo tạo đồng thuận `recipientUnit` |

Biến môi trường được ưu tiên hơn file env của Health. Khi chạy Bệnh viện B trực tiếp bằng Node, Node không tự nạp `.env`. Nếu dùng file này, chạy `node --env-file=.env server/main.mjs`. Với Compose, `compose.yaml` tự đọc `.env` nếu có. Tham khảo `.env.example`.

## API hiện có

- GET /health báo tiến trình Bệnh viện B đang chạy. Route này không kiểm tra readiness của Core.
- GET /api/config trả issuer, client web, tên sản phẩm, cơ sở, cờ demo nếu được bật và `provenance` (`{ consoleUrl, ownerAppId }` hoặc `null`).
- GET /api/me yêu cầu Bearer token và trả danh tính bác sĩ đã xác minh.
- POST /api/referrals/lookup tra phiếu qua Core. API yêu cầu tài khoản physician. Body JSON chỉ có `patientSubject` (Keycloak sub dạng UUID) và `referralId`. Không gửi mã qua URL.

- GET /api/admissions trả danh sách lượt tiếp nhận với trạng thái `waiting`, `called`, `done`, `cancelled` hoặc `unavailable`. Lượt hủy từ Bệnh viện B có thêm `cancellationReason`.
- POST /api/admissions xác nhận tiếp nhận. API chỉ nhận `patientSubject`, `referralId`, `patientName`, `birthYear` (số hoặc null), `sex` (male/female/unknown), `identityConfirmed: true`.
- POST /api/admissions/{id}/call nhận body `{}` và hoàn tất bước chờ của BPMN để gọi người bệnh vào khám.
- POST /api/admissions/{id}/complete nhận body `{}` và chuyển lượt `called` sang `done`.
- POST /api/admissions/{id}/cancel nhận body `{ "reason": "Người bệnh xin về" }`. API chuyển lượt `waiting` hoặc `called` chưa có ghi nhận khám sang `cancelled`. Lý do phải dài từ 5 đến 200 ký tự sau khi bỏ khoảng trắng hai đầu.
- GET /api/demo/referrals trả mẫu giả lập. Route chỉ bật trong demo và chỉ trả mẫu sau khi xác thực bác sĩ.

`complete` và `cancel` trả `200` với `{ admission }`, kể cả khi gửi lại cùng thao tác và lý do. Nếu trạng thái không phù hợp hoặc có xung đột cập nhật, API trả `409 admission_status_conflict`. Nếu lượt đã có ghi nhận khám, thao tác hủy trả `409 admission_has_exam_notes`. API trả `400 invalid_cancellation_reason` nếu lý do không hợp lệ.

Các API nghiệp vụ yêu cầu Bearer token của tài khoản physician và không nhận định danh qua query. JSON POST giới hạn 4 KiB. Riêng API khám cho phép tối đa 16 KiB và API kê đơn cho phép 32 KiB. Core phụ trách lưu dữ liệu, chạy workflow, quản lý đồng thuận và audit. Bệnh viện B dùng Core, không thêm database hay engine riêng.

## Tra cứu chuyển tuyến

Vào **Tiếp nhận**, nhập mã định danh Junctura do người bệnh cung cấp và mã phiếu của Clinic. Bệnh viện B dùng SDK để tìm đúng manifest từ Health. App gửi `{ referralId }` và context `{ purpose: "referral_intake", dataSubject: patientSubject }` qua Core rồi kiểm tra kết quả trước khi hiển thị. Bệnh viện B không gọi trực tiếp Clinic.

Phiếu không chứa họ tên, năm sinh, giới hoặc dị ứng. Giao diện ghi rõ thông tin nào chưa biết hoặc không xem được và không tự lấy thêm từ Clinic. Ngày hiển thị lấy theo ngày phát hành phiếu, không theo ngày cập nhật hồ sơ. Khi bạn sửa mã hoặc đổi tab, kết quả đang xem sẽ mất. Trình duyệt không giữ lại phiếu sau khi đóng.

Khi thiếu đồng thuận, Bệnh viện B hiện thông báo riêng. Người bệnh cần dùng MyHealth hoặc API chủ dữ liệu để cấp cho Bệnh viện B quyền gọi referral-summary với mục đích referral_intake. Năng lực này không hỗ trợ truy cập cấp cứu. Core hiện gộp các lỗi HTTP từ provider thành provider_failed. Chỉ với lỗi này, Bệnh viện B chưa thể kết luận phiếu có tồn tại hay không.

### Điều kiện chạy liên thông local

> Xem tài liệu C4A ở mục [Năng lực của DX-OS](https://github.com/vku2-open-source-2026/junctura-dxos/blob/main/docs/CAPABILITIES.md). Nếu dùng Suite, xem cấu hình đơn vị và provider trong [demo Health](https://github.com/vku2-open-source-2026/junctura-health/blob/main/demo/README.md).
>
> Khi gọi Clinic, runtime Bệnh viện B dùng đồng thuận cấp cho ứng dụng (`consumerAppId`). Nếu có `JUNCTURA_UNIT`, helper demo Bệnh viện B và test tra phiếu tạo đồng thuận `recipientUnit`. Nếu Suite đã cấu hình đơn vị, bạn có thể cấp đồng thuận cho ứng dụng qua MyHealth để thử trên giao diện. [API và phạm vi Core](https://github.com/vku2-open-source-2026/junctura-dxos/blob/main/docs/CORE_API.md) · [Helper demo](../scripts/prepare-referral-demo.mjs) · [Test tra phiếu](../scripts/check-referral-live.mjs)

1. Chuẩn bị Core và Health demo. Bệnh viện B tự đọc `JUNCTURA_URL` cùng client và secret của backend từ file env riêng. Giữ secret ở backend.
2. Lấy ID ứng dụng Clinic từ file demo `junctura-clinic.env` (chỉ lấy JUNCTURA_APP_ID) hoặc đặt trực tiếp `JUNCTURA_REFERRAL_PROVIDER_APP_ID`.
3. Bật C4A theo cấu hình của Core. Chạy `npm run provider:pki -- clinic`, đặt `C4A_ENABLED=true` và thêm `https://clinic.provider.internal:8443` vào allowlist. Khởi động Core cùng `compose.providers.yaml`. Xem docs/CAPABILITY_EXECUTION.md của Core.
4. Chạy provider Clinic qua HTTPS tại origin trên, trong mạng providers và với chứng chỉ do đúng CA cấp. Chỉ chạy giao diện Clinic thì chưa đủ.
5. Kiểm tra đồng thuận của người bệnh và grant Bệnh viện B → Clinic do Health demo:setup tạo đều còn hiệu lực.

Chỉ cần đổi cấu hình local. Giữ nguyên mã Core và hợp đồng Health. Có thể để C4B tắt. Khởi động lại Bệnh viện B khi đổi env.

### Kiểm thử end-to-end có chủ đích

`npm run test:referrals:live` dùng Core local, tài khoản giả lập An và phiếu CT-2026-000123. Trước khi chạy, kiểm tra An chưa có đồng thuận còn hiệu lực cho năng lực này. Script dùng helper PKCE của Core để kiểm tra truy cập bị từ chối khi chưa có đồng thuận. Sau đó, script cấp đồng thuận tạm, lấy phiếu qua provider TLS thật và kiểm tra lỗi phiếu. Trong finally, script thu hồi đồng thuận vừa tạo rồi kiểm tra truy cập đã bị chặn lại. Chỉ chạy script trên môi trường thử. Bạn cần chạy provider và chuẩn bị cấu hình Core trước khi chạy script.

## Tiếp nhận và hàng đợi

Sau khi xem phiếu, bác sĩ đối chiếu mã người bệnh và mã phiếu với người đang tiếp nhận. Nhập họ tên, thêm năm sinh và giới nếu biết, đánh dấu xác nhận rồi bấm **Xác nhận tiếp nhận**. Bệnh viện B tra lại phiếu qua Core để kiểm tra đồng thuận còn hiệu lực và phiếu gửi đến đúng bệnh viện. Họ tên, giới và năm sinh là thông tin bệnh viện tự đối chiếu tại chỗ. Phiếu Clinic không cung cấp các thông tin này.

Bệnh viện B lưu thông tin tối thiểu trong collection app-private `hospital_b_admissions_v1` của Core. Hàng đợi không chứa bản sao chẩn đoán hay xử trí. Workflow `junctura_hospital_b_intake_v1` chỉ nhận một khóa lượt tiếp nhận, không chứa định danh hay họ tên. Workflow bắt đầu, chờ gọi vào khám rồi kết thúc ngay khi bác sĩ gọi người bệnh. Trạng thái đã gọi và trạng thái đã khám xong được ghi nhận riêng. Mức khẩn lấy từ phiếu và không thay thế phân loại lâm sàng.

Sau khi khám, bác sĩ bấm **Đã khám xong**. Để hủy lượt còn chờ hoặc đã gọi, bấm **Hủy lượt**, nhập lý do rồi xác nhận. Bệnh viện B kiểm tra xem lượt đã có ghi nhận khám chưa trước khi hủy. Sau khi lưu, giao diện chuyển lượt ngay sang **Đã khám xong** hoặc **Đã hủy lượt**. Nếu không đọc được trạng thái, giao diện đưa lượt vào **Cần kiểm tra trạng thái**.

Bệnh viện B lưu trạng thái cuối, bác sĩ thực hiện, thời điểm và lý do hủy trong bản ghi tiếp nhận trên Core. Khi cập nhật, app dùng `If-Match` với ETag của bản ghi. Nếu mất phản hồi, app kiểm tra lại bản ghi. Các lượt còn hoạt động vẫn lấy trạng thái từ workflow. Nếu hủy lượt đang chờ, **Hàng đợi** của Bệnh viện B hiển thị trạng thái đã lưu ngay cả khi tác vụ BPMN vẫn còn trong hộp việc Core.

Demo chạy một tiến trình ghi Bệnh viện B và giới hạn 100 bản ghi. Khi đầy, Bệnh viện B chặn tiếp nhận mới. Core chưa có transaction chung cho workflow và data. Nếu lỗi giữa hai bước, workflow có thể chưa gắn với bản ghi. Khi gửi lại cùng khóa, Bệnh viện B dùng lại workflow đó. Demo chưa cam kết hỗ trợ nhiều replica hoặc nhiều writer chạy đồng thời.

### Chuẩn bị quy trình và thử dễ hiểu

Chuẩn bị các điều kiện chạy liên thông local ở trên, gồm provider Clinic chạy qua HTTPS. Chạy các lệnh sau trong thư mục Bệnh viện B.

```powershell
npm run workflow:setup
npm run demo:prepare
npm run build
npm run demo:start
```

Nếu tiến trình Bệnh viện B cũ đang dùng cổng 5186, hãy dừng nó. Mở **http://localhost:5186** rồi đăng nhập `bacsi.benhvienb` bằng mật khẩu trong file `accounts.env` của Health.

1. Vào **Tiếp nhận**, chọn **An — thử xem phiếu** rồi bấm **Tra cứu phiếu**. Provider giả lập trả phiếu có sẵn.
2. Đối chiếu thông tin giả lập đã điền, đánh dấu xác nhận rồi tiếp nhận. Mở hàng đợi và bấm **Gọi vào khám** ở lượt mới. Lượt chuyển sang **Đã gọi vào khám**.
3. Tải lại trang để kiểm tra trạng thái vẫn còn. Khi tiếp nhận lại cùng phiếu, Bệnh viện B báo đã có lượt và không tạo bản trùng. Nếu An đã được gọi từ lần thử trước, app giữ trạng thái đó và không tạo thêm lượt chờ.
4. Chọn mẫu **Đặng Minh Tài — thử thiếu đồng thuận** rồi tra phiếu. Giao diện báo **Chưa có đồng thuận** và chặn tiếp nhận. Hãy dùng mã của mẫu vì mã này có phiếu trong dữ liệu seed của Health.

`workflow:setup` là helper vận hành local. Helper đăng XML của Bệnh viện B qua `POST /v1/workflows/definitions` bằng phiên quản trị tenant. Để lấy phiên, helper dùng `JUNCTURA_CONSOLE_ADMIN_TOKEN` hoặc tự tạo tài khoản console-admin local trong tenant kèm TOTP ngẫu nhiên để qua MFA. Nếu chạy lại với cùng XML, Core trả định nghĩa đã có. Nếu XML đổi, Core tạo phiên bản mới.

Sau khi đăng, người vận hành phải gắn policy đơn vị (`default_unit`, `allowed_units`) và nhóm ứng viên `hospital-b-physicians` vào đúng phiên bản định nghĩa. Core chưa có route công khai cho bước này. App runtime chỉ gọi API công khai của Core và không nhận mật khẩu Flowable.

`demo:prepare` dùng helper PKCE có sẵn để đăng nhập tài khoản bệnh nhân **giả lập**. Helper kiểm tra ca thiếu đồng thuận rồi cấp cho An quyền referral-summary/referral_intake trong 24 giờ. Nếu đã có đồng thuận, helper dùng lại và giữ nguyên quyền đó. `npm run demo:clear` chỉ thu hồi đồng thuận do helper tạo. Chạy `test:referrals:live` trước `demo:prepare` hoặc sau khi đã clear và An không còn đồng thuận nào khác. Chỉ chạy các helper demo với dữ liệu giả lập.

`npm start` mặc định không hiện nút mẫu. Dùng `npm run demo:start` hoặc `HOSPITAL_B_DEMO=true` để bật mẫu giả lập. Nút mẫu chỉ điền biểu mẫu và không cấp quyền. Client và secret của SDK cùng file trạng thái helper luôn nằm ở backend hoặc trong thư mục được gitignore. Đặt `JUNCTURA_DXOS_DIR` để chỉ rõ vị trí Core cho các helper vận hành.

### Thử ca Bình từ Bệnh viện A

Chuẩn bị đồng thuận của Bình cho Bệnh viện B và đăng ký năng lực của A theo hướng dẫn cấu hình. Sau khi A chuyển Bình, nhập mã phiếu chuyển viện mới ở màn **Tiếp nhận**. Đối chiếu hồ sơ từ A với dị ứng từ Clinic, xem **Lịch sử chuyển viện**, rồi xác nhận đối chiếu để mở nút **Nhận**.

## Khám và ghi nhận tại bệnh viện

Để mở lượt khám, chọn **Hàng đợi → Đã gọi vào khám → Mở khám** hoặc chọn người bệnh trong tab **Khám**. Với lượt đã khám xong, chọn **Hàng đợi → Đã khám xong → Mở hồ sơ** để đọc ghi nhận đã lưu, kê đơn hoặc lập chi phí từ ghi nhận đó. Backend chỉ nhận ghi nhận khám mới khi lượt ở trạng thái `called`. Trình duyệt gửi mã lượt. Server lấy mã người bệnh từ bản ghi Bệnh viện B để gọi Clinic.

Bấm **Tải tóm tắt trước khám** để gọi `pre-visit-summary` qua Core theo đúng phiên bản và digest của Health, với input `{}` và context `{ purpose: "treatment", dataSubject }`. Giao diện chỉ tải khi bác sĩ bấm nút. Bản tóm tắt hiển thị tên nguồn, ngày cập nhật, bệnh mạn tính, thuốc đang dùng, tối đa ba lần khám và bốn trạng thái dị ứng. Giao diện nêu riêng dị ứng nặng. Nếu trạm chỉ gửi ngày khám, giao diện giữ nguyên ngày và không thêm giờ. Nếu thông tin định danh của trạm khác thông tin Bệnh viện B đã đối chiếu, giao diện báo chênh lệch và giữ thông tin của Bệnh viện B.

Bác sĩ cần đồng thuận điều trị riêng dù đã có đồng thuận xem phiếu `referral_intake`. Nếu thiếu quyền, giao diện báo thiếu quyền và không hiển thị dữ liệu bị chặn thành “không có dị ứng”. Khi tải lại tóm tắt, giao diện xóa snapshot cũ trước khi gọi. Khi đổi người bệnh, giao diện xóa ngữ cảnh cũ và bỏ qua phản hồi đến muộn. Snapshot phản ánh dữ liệu tại lần tải. App không theo dõi thay đổi đồng thuận ngầm. Giao diện chỉ giữ snapshot Clinic trong bộ nhớ màn hình, không lưu vào Core, localStorage hoặc sessionStorage.

Trong **Ghi khám tại bệnh viện**, bác sĩ nhập lý do khám, kết quả khám hoặc ghi nhận, chẩn đoán hoặc nhận định bằng văn bản và hướng xử trí hoặc kế hoạch. App không gợi ý chẩn đoán hay thuốc. Bác sĩ xác nhận đã kiểm tra trước khi lưu. Bệnh viện B lưu ghi nhận trong collection app-private `hospital_b_exam_notes_v1` của Core, kèm subject, người ghi và thời điểm Core tạo bản ghi. Muốn bổ sung, bác sĩ tạo bản mới. App chưa cho sửa hoặc xóa bản đã lưu. Bác sĩ vẫn có thể ghi khám tại chỗ khi chưa xem được hồ sơ trạm. Quyền xem hồ sơ trạm vẫn được kiểm tra riêng.

Mỗi thao tác lưu dùng một request UUID cố định. Nếu mất phản hồi, giao diện giữ nội dung, khóa ô nhập và cho bác sĩ bấm **Kiểm tra kết quả lưu** hoặc thử lại với cùng nội dung và mã. App không tự đổi mã để ghi lại. Bản nhập chưa lưu chỉ nằm trong bộ nhớ màn hình và sẽ mất khi chuyển màn hoặc tải lại. App không tự lưu nháp. Sau khi tải lại, kiểm tra lịch sử trước khi nhập lại nếu chưa rõ lần lưu trước đã thành công chưa.

Demo dùng một tiến trình ghi Bệnh viện B và giới hạn 100 ghi nhận cho toàn ứng dụng. App đọc hồ sơ trong giới hạn này và chặn ghi mới khi đầy. Khi đọc, Bệnh viện B đối chiếu và gộp các bản cùng mã yêu cầu. Demo chưa bảo đảm mỗi thao tác chỉ ghi một lần khi có nhiều replica hoặc khi yêu cầu bị treo ở Core. Sau khi lưu ghi nhận, bác sĩ bấm **Đã khám xong** để kết thúc lượt.

Trong Hàng đợi, chọn **Mở hồ sơ** ở lượt đã khám xong để xem lại các ghi nhận đã lưu. Các nút **Kê đơn từ ghi nhận này** và **Lập chi phí từ ghi nhận này** vẫn dùng được.

### Thử phần Khám với An

Chạy Core, provider Clinic và Bệnh viện B. Tiếp nhận An rồi gọi vào khám trước khi thử các bước sau.

1. Vào **Khám → Mở khám → Tải tóm tắt trước khám**. Nếu An mới cấp quyền xem phiếu, giao diện báo **Chưa có đồng thuận điều trị**.
2. Chạy `npm run demo:exam:prepare` trong terminal của Bệnh viện B. Helper dùng tài khoản **giả lập** để cấp quyền `pre-visit-summary`/`treatment` trong 24 giờ hoặc dùng quyền có sẵn. Đồng thuận xem phiếu chuyển tuyến giữ nguyên.
3. Bấm tải lại tóm tắt để xem dữ liệu của An và dị ứng Penicillin nặng. Nhập ghi nhận giả lập, đánh dấu xác nhận rồi bấm **Lưu ghi nhận khám**.
4. Đổi tab hoặc tải lại trang rồi mở lại An. Ghi nhận đã lưu vẫn còn tên bác sĩ và thời điểm. Bấm tải lại để xem tóm tắt từ trạm.
5. `npm run demo:exam:clear` chỉ thu hồi quyền điều trị do helper này tạo và giữ nguyên quyền người dùng đã cấp. Nếu không còn quyền điều trị nào khác, giao diện sẽ chặn khi bạn tải lại tóm tắt.

Các API khám nhận POST JSON và yêu cầu tài khoản physician.

- `/api/examinations/open` nhận `{ admissionId }` và trả lượt cùng các ghi nhận thuộc lượt đó.
- `/api/examinations/summary` nhận `{ admissionId }` và đọc tóm tắt qua Core với mục đích điều trị.
- `/api/examinations/notes` nhận `{ admissionId, requestId, reason, findings, diagnosis: { code, name }, plan }`. API trả 201 khi tạo ghi nhận và 200 nếu cùng thao tác đã được lưu. Server lấy danh tính bác sĩ từ token đã xác minh.

## Kê đơn và xác minh đơn

Lưu ghi nhận khám rồi chọn **Kê đơn từ ghi nhận này**. Bác sĩ chọn thuốc và hàm lượng từ danh mục chung `HOSPITAL_DRUGS` của Health, rồi nhập số lượng và cách dùng. App không tự điền liều. Hợp đồng cho phép tối đa 20 thuốc khác nhau, mỗi thuốc có số lượng 1–1000. Demo cho chọn hạn đơn từ 1–30 ngày. Khoảng ngày này chỉ áp dụng cho phần mềm demo.

Bấm **Kiểm tra dị ứng và xem lại đơn** để Bệnh viện B gọi `allergy-list` qua Core với input `{}` và `purpose: treatment`. App lấy dataSubject từ lượt tiếp nhận. Quyền xem `pre-visit-summary` chưa bao gồm quyền gọi `allergy-list`. Nếu thiếu đồng thuận hoặc nguồn dữ liệu báo lỗi, app chặn phát hành đơn. Bác sĩ không thể dùng lý do để bỏ qua kiểm tra quyền. Nếu chưa có ghi nhận dị ứng hoặc dữ liệu cũ hơn 365 ngày, bác sĩ phải rà soát và ghi lý do. Kết quả ghi rõ nguồn, ngày và giữ nguyên bốn trạng thái dị ứng.

Demo chỉ so tên thuốc với tên chất gây dị ứng và dùng ánh xạ **Penicillin → Amoxicillin**, tham khảo [NHS về Amoxicillin](https://www.nhs.uk/medicines/amoxicillin/who-can-and-cannot-take-amoxicillin/). Phép so này không tra tương tác thuốc, tá dược hay thương hiệu và không bao quát mọi phản ứng chéo. Chưa phát hiện trùng khớp vẫn chưa đủ để kết luận thuốc an toàn. Demo không chẩn đoán, gợi ý thuốc hay tính liều.

Khi phát hiện xung đột, giao diện cảnh báo và chặn phát hành. Để tiếp tục trong demo, bác sĩ phải nhập lý do dài ít nhất 10 ký tự và xác nhận riêng. Quy tắc chưa qua thẩm định lâm sàng và chỉ dùng với dữ liệu giả lập.

Khi bác sĩ đổi thuốc, số lượng, cách dùng, hạn đơn hoặc ghi nhận làm căn cứ, giao diện bỏ kết quả kiểm tra cũ. Sau khi xem lại, đánh dấu đã rà soát rồi bấm **Phát hành đơn thuốc**. Backend kiểm tra lại quyền và dị ứng ngay lúc phát hành. Đơn ghi danh tính bác sĩ từ token đã xác minh và giữ lại lý do cùng các cảnh báo. Nếu dữ liệu thay đổi sau khi xem trước, server có thể yêu cầu rà soát lại.

Bệnh viện B lưu đơn trong collection app-private `hospital_b_prescriptions_v1` của Core. Mã `DT-…` giữ nguyên theo request UUID. Đơn có thời điểm lập, thời điểm hết hạn và ghi nhận khám làm căn cứ. Gửi lại cùng thao tác không tạo thêm đơn. Nếu mất phản hồi, giao diện giữ nội dung và mã để bác sĩ kiểm tra kết quả phát hành hoặc thử lại cùng thao tác. Bản nhập chưa phát hành chỉ nằm trong bộ nhớ màn hình. Nếu đã tải lại trang khi chưa rõ kết quả, kiểm tra danh sách đơn trước khi nhập lại.

Tab **Đơn thuốc** hiển thị đơn đã lưu, kể cả đơn hết hạn. Demo chưa hỗ trợ sửa hoặc hủy đơn, in đơn, mã QR hay đồng bộ phát thuốc. Ban đầu, `dispensed` có giá trị false. Nhãn **Chưa ghi nhận phát thuốc** cho biết Bệnh viện B chưa có thông tin xác nhận nhà thuốc đã phát hay chưa. Hợp đồng `prescription-verify` chỉ đọc. Chưa có hợp đồng gửi kết quả phát thuốc về Bệnh viện B.

Demo dùng một writer và giới hạn 100 bản ghi như các module khác. App chưa bảo đảm exactly-once khi chạy nhiều replica. Khi chạm giới hạn, app dừng tạo và xác minh đơn để tránh trả sai nếu đơn nằm ngoài trang đầu.

### Thử kê đơn

1. Sau khi gọi An vào khám và lưu ghi nhận, chạy `npm run demo:rx:prepare` để chuẩn bị riêng quyền allergy-list/treatment trong 24 giờ cho An giả lập.
2. Vào Khám, mở An rồi chọn **Kê đơn từ ghi nhận này**. Chọn Amoxicillin, nhập nội dung kiểm thử rồi bấm kiểm tra. Giao diện báo dị ứng Penicillin nặng. Nút phát hành vẫn khóa nếu chưa có lý do hoặc chưa xác nhận.
3. Để thử việc xóa kết quả cũ, có thể đổi sang một thuốc khác trong danh mục. Chỉ thực hiện với đơn giả lập, không dùng thao tác này để chọn thuốc điều trị. Chạy lại bước kiểm tra, xem lại rồi phát hành đơn giả lập.
4. Tải lại trang và mở Đơn thuốc để kiểm tra mã và nội dung vẫn còn. `npm run demo:rx:clear` chỉ thu hồi quyền do helper này tạo, giữ nguyên quyền xem tóm tắt và phiếu chuyển tuyến.

### Provider xác minh cho Pharmacy

> Nếu dữ liệu Suite đã lưu theo đơn vị, provider trong tiến trình web có thể đọc theo `JUNCTURA_UNIT` qua scope `hospital-data-unit`. Tiến trình provider riêng trong Compose và các script live xác minh đơn và chi phí hiện đọc qua client backend mặc định. Trong phạm vi ứng dụng, client này chỉ đọc được bản ghi chưa gắn đơn vị. [Token provider theo đơn vị](../server/core.mjs) · [Điểm chạy provider riêng](../server/provider-main.mjs) · [Test đơn](../scripts/check-prescriptions-live.mjs) · [Test chi phí](../scripts/check-costs-live.mjs)

Để bật provider, cấu hình `HOSPITAL_B_PROVIDER_TLS_CERT`, `HOSPITAL_B_PROVIDER_TLS_KEY`, `HOSPITAL_B_PROVIDER_PORT` (8447) và `HOSPITAL_B_PROVIDER_BIND` (mặc định loopback). Bệnh viện B đọc `JUNCTURA_PHARMACY_APP_ID` hoặc lấy app ID từ env Pharmacy do Health tạo. Giữ credential Pharmacy ngoài runtime Bệnh viện B. Muốn chạy riêng provider, dùng `node server/provider-main.mjs`.

Provider nhận `POST /capabilities/prescription-verify`. Provider dùng `redeemTicket` trong SDK của Core để đổi vé một lần với input digest, rồi đối chiếu capability, version, digest, ứng dụng provider và caller, invocation và context `dispensing`. Quyền xem phiếu, xem tóm tắt hoặc truy cập cấp cứu không dùng được tại đây. Provider chỉ đọc đơn của dataSubject trong vé.

Kết quả chỉ có `{ output: { valid, issuedAt, expiresAt, items, dispensed } }`. Provider không trả tên, chẩn đoán hay ghi nhận khám. Nếu đơn sai người hoặc không tồn tại, provider trả valid=false, items rỗng và mốc ngày placeholder 1970 theo yêu cầu của schema. Đơn hết hạn không trả danh sách thuốc. Chưa có chức năng đánh dấu phát thuốc.

Để chạy provider local trong mạng Compose của Core, chạy các lệnh sau tại repo DX-OS.

```powershell
npm run provider:pki -- clinic hospital-b
# Giữ origin Clinic và bổ sung Bệnh viện B trong .env:
# C4A_INTERNAL_PROVIDER_ORIGINS=["https://clinic.provider.internal:8443","https://hospital-b.provider.internal:8447"]
docker compose -f compose.yaml -f compose.providers.yaml up -d core
```

Sau đó, chạy các lệnh dưới đây tại Bệnh viện B.

```powershell
npm run demo:provider:up
npm run demo:pharmacy:prepare
npm run test:prescriptions:live
```

Helper Pharmacy chỉ cấp đồng thuận giả lập `prescription-verify/dispensing` cho An trong 24 giờ. `demo:pharmacy:clear` chỉ thu hồi quyền do helper đó tạo. Trước khi chạy kiểm thử live, An phải có đơn chưa hết hạn. Test dùng đơn có sẵn và không tự kê thêm. Client Pharmacy gọi provider TLS qua Core. Test xác minh một đơn có thật và một mã không tồn tại, đồng thời kiểm tra các trường theo hợp đồng. Core vẫn xử lý grant, đồng thuận và audit.

Compose của provider local không mở cổng host. Cấu hình dùng CA riêng, kiểm tra hostname và tách mạng provider khỏi mạng edge. Compose mount mã, node_modules, seed công khai và đúng key Bệnh viện B ở chế độ chỉ đọc. Loopback bridge chỉ để SDK kết nối đến Gateway trong mạng demo. Cấu hình này chỉ dùng cho demo local. Core cần image `junctura-core:local` và hai mạng edge/providers. Nếu khác mặc định, đặt `JUNCTURA_DXOS_DIR`, `JUNCTURA_EDGE_NETWORK` và `JUNCTURA_PROVIDERS_NETWORK` theo môi trường của bạn. `npm run demo:provider:down` chỉ dừng container provider này và giữ dữ liệu Core.

Các API kê đơn yêu cầu tài khoản physician.

- GET `/api/prescriptions` trả danh sách đơn của Bệnh viện B.
- POST `/api/prescriptions/open` nhận `{ admissionId }` và trả ghi nhận khám làm căn cứ, danh mục thuốc và đơn của lượt.
- POST `/api/prescriptions/check` nhận `{ admissionId, noteId, items, validDays }` để kiểm tra dị ứng hiện tại.
- POST `/api/prescriptions/issue` nhận các trường của check và thêm `{ requestId, reviewConfirmed: true, overrideReason }`. API trả 201 khi tạo đơn và 200 nếu cùng thao tác đã được lưu.

## Truy cập dữ liệu cấp cứu

Bác sĩ Bệnh viện B đã xác thực có thể mở tab **Cấp cứu**. Nếu thiếu đồng thuận điều trị, bác sĩ có thể mở tab này từ màn Khám. Luồng này không cần lượt tiếp nhận hay phiếu chuyển tuyến, nên dùng được với ca mẫu Bình dù Bình chưa có phiếu. Phạm vi hiện tại chỉ gồm truy cập dữ liệu khi cấp cứu. Demo chưa hỗ trợ quản lý điều trị cấp cứu, phân loại hay vận chuyển người bệnh.

1. Nhập mã người bệnh và chọn **Tóm tắt trước khám** hoặc **Danh sách dị ứng**. Đối chiếu đúng người bệnh và đánh dấu xác nhận.
2. Chọn **Nhập lý do truy cập cấp cứu**. Trong hộp thoại Health UI, nhập lý do rồi xác nhận lại người bệnh, dữ liệu cần xem và lý do. Nếu hủy ở bước nào, Core cũng không nhận tác vụ.
3. Bệnh viện B dùng SDK để gọi đúng manifest, version và digest của Clinic với input `{}` và context `{ purpose: "treatment", dataSubject, emergency: true, justification }`. Lý do dài 10–500 ký tự và không chứa ký tự điều khiển. Core bỏ bước kiểm tra đồng thuận cho lượt này và vẫn áp dụng grant, quyền ứng dụng, vé provider, nhật ký và hậu kiểm.
4. Trong lúc chờ hoặc xem kết quả, giao diện hiện dải **Đang truy cập khẩn cấp** kèm lý do và nút kết thúc. Dải này đi cùng thanh định danh khi cuộn. Kết quả ghi rõ nguồn, ngày và bốn trạng thái dị ứng. Vì allergy-list không trả định danh, giao diện không tự điền họ tên, năm sinh hay giới.
5. Bấm **Kết thúc truy cập khẩn cấp** để bỏ hồ sơ khỏi màn xem và đóng yêu cầu tại Bệnh viện B. Đổi tab hoặc tải lại cũng xóa nội dung khỏi bộ nhớ màn hình. Thao tác kết thúc giữ nguyên sự kiện Core, không thu hồi dữ liệu đã tải và không tự duyệt hậu kiểm. Màn xem tự đóng chậm nhất sau khoảng 5 phút. Backend từ chối dùng lại yêu cầu đã đóng hoặc quá 5 phút. Bệnh viện B không lưu bản sao hồ sơ vào app-private collection, localStorage hoặc sessionStorage.

Truy cập cấp cứu chỉ áp dụng cho hai năng lực trên. Luồng này không mở `referral-summary`, `prescription-verify` hay chi phí và không bỏ qua quyền kê đơn. Mỗi lần xác nhận chỉ gọi một năng lực và tạo tối đa một tác vụ cấp cứu. Kê đơn và đọc dữ liệu theo luồng thông thường vẫn cần đồng thuận.

### Liên kết yêu cầu và lịch sử

> Bệnh viện B hiện đọc `GET /v1/exceptional-accesses`. Quản trị viên dùng API hậu kiểm theo [hợp đồng DX-OS](https://github.com/vku2-open-source-2026/junctura-dxos/blob/main/docs/contracts/capability-api-v1.openapi.json). Các route `/v1/emergency-accesses` bên dưới là tên cũ.

Bệnh viện B lưu **chỉ mục yêu cầu** trong collection app-private `hospital_b_emergency_requests_v1` của Core. Chỉ mục gồm mã thao tác, mã người bệnh, năng lực, lý do, bác sĩ đã xác minh, thời điểm và mã execution. Bệnh viện B dùng metadata này để nối yêu cầu của bác sĩ với tác vụ Core. Chỉ mục không chứa kết quả y tế. Core vẫn phụ trách nhật ký bảo vệ, audit, đồng thuận và hậu kiểm. Bệnh viện B không có thuật toán riêng cho các bước này.

Server ghi chỉ mục trước khi gửi và gắn mã execution ngay sau khi Core nhận. Nếu mất phản hồi, hãy thử lại với cùng mã idempotency, người bệnh, lý do và bác sĩ để server đối chiếu. Đừng tự tạo mã mới khi chưa rõ kết quả. Nếu yêu cầu chưa có mã execution, Bệnh viện B chưa thể xác nhận truy cập thành công. Core có thể đã nhận yêu cầu mà chưa trả mã. Nếu yêu cầu đã hết hạn và vẫn cần truy cập cấp cứu, hãy xác nhận lại bằng mã mới.

Demo dùng một writer và giới hạn 100 bản ghi. Demo chưa bảo đảm exactly-once khi chạy nhiều replica. Việc khôi phục chỉ mục bị xóa ngoài ứng dụng cũng chưa được bảo đảm.

Mục **Yêu cầu cấp cứu của Bệnh viện B** lấy metadata từ Core Data và trạng thái execution từ Core. Lịch sử không trả nội dung hồ sơ. API kết quả hậu kiểm `/v1/emergency-accesses` yêu cầu `trust.approve`. Với client Bệnh viện B thông thường, giao diện báo chỉ quản trị viên xem được kết quả và không suy đoán yêu cầu đã duyệt hay còn chờ. Nếu client có quyền đọc, màn hình chỉ hiện kết quả của các mã execution có trong chỉ mục Bệnh viện B. App không cấp thêm quyền quản trị và không có route duyệt.

Core chặn khi có **5 lần truy cập chưa hậu kiểm cho cùng ứng dụng** (`429 emergency_review_backlog`), kể cả khi các lượt thuộc nhiều bác sĩ. Khi chạm giới hạn, liên hệ quản trị viên DX-OS. Đóng màn xem không giảm số lượt chờ hậu kiểm. Quản trị viên dùng các API sau để hậu kiểm.

- GET `/v1/emergency-accesses`
- POST `/v1/emergency-accesses/{executionId}/review`, `{ decision: "justified" | "unjustified", note }`

Bệnh viện B không gọi API ghi quyết định này. Người bệnh có thể dùng tài khoản của mình để xem lượt truy cập và trạng thái hậu kiểm qua `/v1/me/data-access`.

### Thử với Bình giả lập

Giữ Core và provider Clinic đang chạy rồi khởi động Bệnh viện B bằng `npm run demo:start`. Trong **Cấp cứu**, bấm **Bình — thử truy cập cấp cứu**. Nút mẫu chỉ điền mã và không cấp đồng thuận. Đối chiếu mã và ghi rõ trong lý do rằng bạn đang thử bằng dữ liệu giả lập. Hoàn tất hai bước xác nhận, xem kết quả rồi kết thúc lượt truy cập. Tránh chạy nhiều lần liên tiếp để hàng chờ hậu kiểm không bị đầy.

`npm run test:emergency:live` kiểm tra yêu cầu đã có của Bình. Có thể truyền executionId làm đối số. Script dùng client Bệnh viện B để đọc metadata và trạng thái. Sau đó, script đăng nhập tài khoản Bình giả lập qua helper PKCE của Core để xác nhận chưa có đồng thuận tương ứng. Script cũng kiểm tra nhật ký của Bình có `emergency=true`, `purpose=treatment` và trạng thái hậu kiểm. Script chỉ đọc, không tạo lần truy cập cấp cứu, thu hồi consent, duyệt hay xóa mục chờ. Lượt QA của module được giữ lại cho quản trị viên kiểm tra.

Các API cấp cứu yêu cầu tài khoản physician và không nhận định danh qua query. JSON POST tối đa 4 KiB.

- GET `/api/emergency/demo` trả mã mẫu sau khi xác thực và chỉ dùng trong chế độ demo.
- GET `/api/emergency/history` trả chỉ mục yêu cầu và trạng thái đối chiếu với Core.
- POST `/api/emergency/access` nhận `{ operationId, patientSubject, capability, justification, identityConfirmed: true, confirmed: true }`. Trường capability chỉ nhận pre-visit-summary hoặc allergy-list.
- POST `/api/emergency/end` nhận `{ operationId }`. Chỉ bác sĩ sở hữu yêu cầu mới được đóng. Thao tác này không hủy execution hay quyết định hậu kiểm của Core.

## Năng lực còn lại

Bệnh viện B đã gọi được `referral-summary`, `pre-visit-summary` và `allergy-list`. App cũng đã có provider `prescription-verify` và `claim-verify`. `vaccination-history` để xử lý ở issue sau. Các hợp đồng lấy từ @junctura/health-contracts.

## Kiểm thử và giấy phép

```powershell
npm run check
npm test
npm run web:test
npm run build
python -m pip install -r requirements-reuse.txt
npm run check:reuse
```

Nếu Python hệ thống chưa có pip, dùng `uv run --no-project --python 3.12 --with-requirements requirements-reuse.txt python -m reuse lint`. Bản build giữ thông báo bản quyền của thư viện và font trong `web/dist/notices/`.

Dự án dùng giấy phép Apache-2.0. Bệnh viện B dùng lại khung cấu hình, xác minh token và PKCE từ Clinic. Giao diện dùng @junctura/health-ui. Xem NOTICE, THIRD-PARTY.md và CONTRIBUTING.md.

## Chi phí và xác minh cho bảo hiểm

Trong **Khám**, mở người bệnh đã được gọi vào khám rồi chọn **Lập chi phí từ ghi nhận này** ở một ghi nhận đã lưu. Nhập 1–20 khoản. Với mỗi khoản, nhập mô tả, số lượng nguyên từ 1–1000 và đơn giá nguyên VND (có thể nhập 0). Đơn giá nhập ở đây chỉ là dữ liệu chạy thử. Biểu giá chính thức nằm ngoài phạm vi demo. Máy chủ tự tính tổng, tối đa 1.000.000.000.000 VND. API không nhận tổng tiền hay định danh bác sĩ từ trình duyệt.

Xác nhận đúng người bệnh và nội dung rồi bấm **Lưu hồ sơ chi phí**. Bệnh viện B lưu hồ sơ trong collection riêng `hospital_b_costs_v1` của ứng dụng trên Core. Mỗi hồ sơ có mã `HS-...`, thời gian, người lập và ghi nhận khám gốc. Mở tab **Chi phí** để xem lại hồ sơ. Demo chưa hỗ trợ chỉnh sửa, hủy, gửi yêu cầu bảo hiểm, phê duyệt hay thanh toán. Giao diện hiển thị **Chưa có phản hồi từ bảo hiểm**. Việc xác minh chỉ dùng để đối chiếu và không quyết định chi trả.

Nếu mất phản hồi khi lưu, giao diện khóa nội dung. Nút **Thử lại cùng hồ sơ chi phí** gửi lại cùng request ID. Hãy ở lại màn hình và giữ thao tác hiện tại cho đến khi rõ kết quả, vì mã thử lại chỉ lưu trong phiên màn hình. Máy chủ đối chiếu request ID với Core khi mất phản hồi và sau khi khởi động lại.

Demo giới hạn 100 dòng dữ liệu thô và một tiến trình ghi. Core chưa có transaction/CAS cho luồng này, nên demo chưa bảo đảm exactly-once khi chạy nhiều replica. Khi đạt giới hạn, API xác minh trả lỗi để tránh báo sai rằng hồ sơ không khớp.

Provider HTTPS dùng chung `compose.provider-demo.yaml` và không mở cổng host. Với endpoint chỉ đọc `/capabilities/claim-verify`, provider dùng SDK Core để đổi vé một lần, rồi kiểm tra caller Insurance, provider, capability, version, digest, invocation, người bệnh và mục đích `claim_review`. Endpoint này không hỗ trợ truy cập cấp cứu. Core kiểm tra grant, đồng thuận và ghi nhật ký. Bệnh viện B không tự cấp quyền.

Theo hợp đồng Health, input là `{claimId, amountVnd}` và output chỉ có `{matches, checkedAt}`. Provider không trả số tiền đúng, tên người bệnh, dòng chi phí hay chẩn đoán. Nếu mã không tồn tại, không đúng người bệnh hoặc sai số tiền, provider trả `matches:false`. Nếu hạ tầng gặp sự cố, provider trả lỗi.

Để kiểm thử, dùng dữ liệu giả lập của An và Core local đã được Health đăng ký grant.

```powershell
npm run demo:provider:up
npm run demo:insurance:prepare
npm run demo:start
# Mở http://localhost:5186, lập một hồ sơ chi phí giả cho An.
npm run test:costs:live
# Thu hồi riêng đồng thuận do helper này đã tạo khi kết thúc demo:
npm run demo:insurance:clear
```

Helper chỉ dùng tài khoản giả lập của An để cấp hoặc kiểm tra đồng thuận claim-verify cho Insurance trong 24 giờ. Test live dùng client Insurance gọi provider TLS của Bệnh viện B qua Core. Test kiểm tra số tiền đúng, số tiền sai và mã không tồn tại, đồng thời xác nhận output có đúng hai trường. Test không tạo hồ sơ bảo hiểm, quyết định hay giao dịch tiền. Module này chưa có giao diện Insurance.

Bác sĩ dùng GET `/api/costs`, POST `/api/costs/open` với `{admissionId}` và POST `/api/costs/create` với `{admissionId,noteId,requestId,items,confirmed:true}`. Các route POST chỉ nhận JSON tối đa 16 KiB. API không nhận mã người bệnh qua query. Backend kiểm tra ghi nhận khám thuộc đúng lượt `called` hoặc `done` rồi lấy người bệnh từ hồ sơ trên Core.
