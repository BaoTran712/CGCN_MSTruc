-- Đồng bộ danh mục 8 biểu mẫu CGCN trên từng database.
-- File chỉ thêm/cập nhật các dòng document_templates chính thức;
-- không xóa hay thay đổi users, dossiers, hồ sơ, lịch sử hoặc tệp tải lên.
--
-- Kiểm tra DB_NAME trong server/.env. Nếu tên database khác, sửa dòng USE bên dưới.
-- Nếu database thiếu bảng/cột runtime, chạy npm run db:migrate trước khi dùng file này.

USE `ctump_docugov`;
SET NAMES utf8mb4;

START TRANSACTION;

INSERT INTO `document_templates`
  (`id`, `code`, `title`, `category`, `description`, `version`, `file_name`, `is_active`)
VALUES
  ('tmpl-cgcn-1a', 'Mẫu 1a-TT.CGCN', 'Tờ trình về việc chuyển giao tri thức từ kết quả đề tài nghiên cứu', 'Đào tạo & Tri thức', 'Tờ trình trình Ban Giám hiệu Trường Đại học Y Dược Cần Thơ xin phê duyệt chuyển giao tri thức vào giảng dạy, tập huấn.', '2026.1', 'mau_1a_chuan.docx', 1),
  ('tmpl-cgcn-2a', 'Mẫu 2a-KH.CGCN', 'Kế hoạch tổ chức chuyển giao công nghệ trong trường', 'Khoa học Công nghệ', 'Kế hoạch chi tiết về nhân sự, hội thảo, kinh phí và rủi ro chuyển giao công nghệ ứng dụng.', '2026.1', 'mau_2a_chuan.docx', 1),
  ('tmpl-cgcn-1b', 'Mẫu 1b-TT.CGCN', 'Tờ trình chuyển giao công nghệ cho đối tác ngoài trường không lợi nhuận', 'Khoa học Công nghệ', 'Tờ trình chuyển giao công nghệ cho đối tác ngoài trường không lợi nhuận', '2026.1', 'mau_1b_chuan.docx', 1),
  ('tmpl-cgcn-2b', 'Mẫu 2b-KH.CGCN', 'Kế hoạch chuyển giao công nghệ cho đối tác ngoài trường không lợi nhuận', 'Khoa học Công nghệ', 'Kế hoạch chuyển giao công nghệ cho đối tác ngoài trường không lợi nhuận', '2026.1', 'mau_2b_chuan.docx', 1),
  ('tmpl-cgcn-1c', 'Mẫu 1c-TT.CGCN', 'Tờ trình thực hiện dịch vụ khoa học công nghệ cho đối tác ngoài trường', 'Khoa học Công nghệ', 'Tờ trình thực hiện dịch vụ khoa học công nghệ cho đối tác ngoài trường', '2026.1', 'mau_1c_chuan.docx', 1),
  ('tmpl-cgcn-2c', 'Mẫu 2c-KH.CGCN', 'Kế hoạch thực hiện dịch vụ khoa học công nghệ cho đối tác ngoài trường', 'Khoa học Công nghệ', 'Kế hoạch thực hiện dịch vụ khoa học công nghệ cho đối tác ngoài trường', '2026.1', 'mau_2c_chuan.docx', 1),
  ('tmpl-cgcn-1d', 'Mẫu 1d-TT.CGCN', 'Tờ trình chuyển giao công nghệ xuống bệnh viện trường', 'Khoa học Công nghệ', 'Tờ trình chuyển giao công nghệ xuống bệnh viện trường', '2026.1', 'mau_1d_chuan.docx', 1),
  ('tmpl-cgcn-2d', 'Mẫu 2d-KH.CGCN', 'Kế hoạch chuyển giao công nghệ xuống bệnh viện trường', 'Khoa học Công nghệ', 'Kế hoạch chuyển giao công nghệ xuống bệnh viện trường', '2026.1', 'mau_2d_chuan.docx', 1)
ON DUPLICATE KEY UPDATE
  `code` = VALUES(`code`),
  `title` = VALUES(`title`),
  `category` = VALUES(`category`),
  `description` = VALUES(`description`),
  `version` = VALUES(`version`),
  `file_name` = VALUES(`file_name`),
  `is_active` = 1;

COMMIT;

-- Kết quả mong đợi: 8 mẫu chính thức đang hoạt động, tạo thành 4 cặp 1a/2a ... 1d/2d.
SELECT `code`, `is_active`
FROM `document_templates`
WHERE `id` IN (
  'tmpl-cgcn-1a', 'tmpl-cgcn-2a',
  'tmpl-cgcn-1b', 'tmpl-cgcn-2b',
  'tmpl-cgcn-1c', 'tmpl-cgcn-2c',
  'tmpl-cgcn-1d', 'tmpl-cgcn-2d'
)
ORDER BY `code`;
