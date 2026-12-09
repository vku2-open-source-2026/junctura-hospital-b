<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# Đóng góp

1. Tạo Issue trước khi bắt tay vào mỗi việc. Tạo nhánh `feat/<việc>` hoặc `fix/<việc>` từ nhánh nền mới nhất.
2. Dùng lại Junctura DX-OS cùng hợp đồng và giao diện của Junctura Health. Tham khảo Clinic.
3. Viết commit message theo Conventional Commits. Đừng push trực tiếp lên nhánh nền.
4. Chạy `npm run check`, `npm test`, `npm run web:test`, `npm run build`, `npm run check:reuse`.
5. Mở PR với tiêu đề tiếng Anh và mô tả tiếng Việt. Thêm `Closes #<Issue>` vào mô tả. PR cần CI xanh và có người khác duyệt.
6. Ghi SPDX Apache-2.0 cho mọi file. Với file không hỗ trợ comment, khai báo trong REUSE.toml.
7. Đừng commit secret, node_modules hay dữ liệu thật. Nhớ cập nhật CHANGELOG.

Xem chuẩn giao diện tại https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/DESIGN.md
