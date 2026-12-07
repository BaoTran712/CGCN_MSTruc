-- ===================================================================================
-- HỆ THỐNG QUẢN LÝ HỒ SƠ CHUYỂN GIAO CÔNG NGHỆ (CGCN) - ĐẠI HỌC Y DƯỢC CẦN THƠ (CTUMP)
-- Database Schema Chuẩn 3NF - Hỗ trợ đầy đủ True Flow & False Flow (6 trạng thái)
-- ===================================================================================

-- Cấu trúc tham chiếu an toàn. Dùng npm run db:migrate để nâng cấp database hiện có.

-- 1. BẢNG DANH MỤC ĐƠN VỊ / KHOA / PHÒNG BAN (departments)
CREATE TABLE IF NOT EXISTS `departments` (
  `id` VARCHAR(50) NOT NULL,
  `code` VARCHAR(50) NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `short_name` VARCHAR(50) NULL,
  `dean_name` VARCHAR(150) NULL,
  `email` VARCHAR(150) NULL,
  `phone` VARCHAR(50) NULL,
  `is_active` TINYINT(1) DEFAULT 1,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dept_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. BẢNG NGƯỜI DÙNG NỘI BỘ (users)
CREATE TABLE IF NOT EXISTS `users` (
  `id` VARCHAR(50) NOT NULL,
  `email` VARCHAR(150) NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `role` ENUM('USER', 'DEPT_HEAD', 'KHCN_REVIEWER', 'RECTOR', 'CLERK', 'SYSTEM_ADMIN', 'ADMIN') NOT NULL DEFAULT 'USER',
  `title` VARCHAR(150) NULL,
  `department_id` VARCHAR(50) NULL,
  `department` VARCHAR(150) NULL,
  `phone` VARCHAR(30) NULL,
  `department_head` VARCHAR(150) NULL,
  `official_email` VARCHAR(150) NULL,
  `avatar` VARCHAR(255) NULL,
  `is_active` TINYINT(1) DEFAULT 1,
  `anonymized_at` TIMESTAMP NULL DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_email` (`email`),
  KEY `fk_user_dept` (`department_id`),
  CONSTRAINT `fk_user_dept` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. BẢNG BIỂU MẪU CHUẨN CGCN (document_templates)
CREATE TABLE IF NOT EXISTS `document_templates` (
  `id` VARCHAR(50) NOT NULL,
  `code` VARCHAR(50) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `category` VARCHAR(100) NOT NULL DEFAULT 'Khoa học Công nghệ',
  `description` TEXT NULL,
  `version` VARCHAR(20) DEFAULT '2026.1',
  `file_name` VARCHAR(255) NOT NULL,
  `fields_config` JSON NULL,
  `is_active` TINYINT(1) DEFAULT 1,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tmpl_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. BẢNG HỒ SƠ CGCN (dossiers / applications) - HỖ TRỢ TRUE FLOW + FALSE FLOW (6 TRẠNG THÁI)
CREATE TABLE IF NOT EXISTS `dossiers` (
  `id` VARCHAR(50) NOT NULL,
  `code` VARCHAR(50) NOT NULL COMMENT 'Mã định danh duy nhất: CGCN-2026-XXXX',
  `title` VARCHAR(255) NOT NULL,
  `user_id` VARCHAR(50) NOT NULL,
  `template_id` VARCHAR(50) NOT NULL,
  `department_id` VARCHAR(50) NULL,
  `department_name` VARCHAR(150) NULL,

  -- 6 Trạng thái chính (True Flow + False Flow) + các alias tương thích
  `status` ENUM(
    'SUBMITTED',                -- 1. Đã gửi / Chờ duyệt (hoặc Đã nộp lại)
    'RETURNED_FOR_REVISION',    -- 2. Trả về sửa lỗi (Luồng False)
    'VALIDATED',                -- 3. Đã hợp lệ / Hồ sơ đã được duyệt
    'PENDING_SIGNED_REVIEW',    -- 4. Chờ duyệt (Sau khi Thầy/Cô upload bản ký phòng ban)
    'WAITING_RECTOR_SIGNATURE', -- 5. Chờ ký Hiệu trưởng
    'SIGNED_ARCHIVED',          -- 6. Đã ký và lưu trữ
    'NEW',
    'NEEDS_REVISION',
    'PRECHECK_PASSED',
    'WAITING_FOR_SUBMISSION',
    'FACULTY_SIGNED',
    'SCHOOL_SIGNING',
    'SIGNED',
    'COMPLETED',
    'DRAFT',
    'CANCELLED'
  ) NOT NULL DEFAULT 'SUBMITTED',

  `current_version` INT NOT NULL DEFAULT 1 COMMENT 'Phiên bản tài liệu hiện tại (v1, v2, v3...)',
  `applicant_email` VARCHAR(150) NULL COMMENT 'Email của Thầy/Cô nộp đơn để gửi Gmail SMTP',
  `form_data` JSON NOT NULL COMMENT 'Dữ liệu Web Form đã làm sạch (Single Source of Truth)',
  `has_workshop` TINYINT(1) DEFAULT 0,
  `has_financial_implication` TINYINT(1) DEFAULT 0,

  -- Dữ liệu mở rộng luồng kép 1A & 2A (Đặc tả cập nhật)
  `ten_de_tai` VARCHAR(255) NULL COMMENT 'Tên đề tài nghiên cứu chuyển giao tri thức',
  `truong_don_vi` VARCHAR(150) NULL COMMENT 'Họ tên Trưởng đơn vị',
  `status_1a` VARCHAR(30) DEFAULT 'PENDING' COMMENT 'Trạng thái duyệt 1a: PENDING, APPROVED, RETURNED',
  `status_2a` VARCHAR(30) DEFAULT 'PENDING' COMMENT 'Trạng thái duyệt 2a: PENDING, APPROVED, RETURNED',
  `rejected_target` VARCHAR(20) NULL DEFAULT NULL COMMENT 'Biểu mẫu mục tiêu bị trả về: 1a, 2a, both',
  `rejection_reason_1a` TEXT NULL COMMENT 'Lý do trả về riêng cho Biểu mẫu 1a',
  `rejection_reason_2a` TEXT NULL COMMENT 'Lý do trả về riêng cho Biểu mẫu 2a',
  `form_data_1a` JSON NULL COMMENT 'Dữ liệu biểu mẫu 1a trong bộ hồ sơ kép',
  `form_data_2a` JSON NULL COMMENT 'Dữ liệu biểu mẫu 2a trong bộ hồ sơ kép',
  `signature_config` JSON NULL COMMENT 'Cấu hình khung chữ ký động (phòng ban, BGH, nơi nhận)',

  -- Đường dẫn tài liệu đồng bộ theo phiên bản hiện tại (v1, v2...)
  `generated_docx_path` VARCHAR(500) NULL COMMENT 'Đường dẫn file Word (.docx) phiên bản mới nhất',
  `generated_pdf_path` VARCHAR(500) NULL COMMENT 'Đường dẫn file PDF (.pdf) phiên bản mới nhất',
  `docx_file_url` VARCHAR(500) NULL,
  `to_trinh_docx_url` VARCHAR(500) NULL,
  `ke_hoach_docx_url` VARCHAR(500) NULL,

  -- Tài liệu qua các bước duyệt & trình ký
  `approved_pdf_path` VARCHAR(500) NULL COMMENT 'File PDF chuẩn chốt khi Admin nhấn Duyệt (VALIDATED)',
  `precheck_pdf_url` VARCHAR(500) NULL,
  `department_signed_files` JSON NULL COMMENT 'Danh sách file PDF đã ký phòng ban + ảnh/PDF minh chứng',
  `resubmitted_signed_files` JSON NULL,
  `faculty_signed_pdf_url` VARCHAR(500) NULL,
  `evidence_files` JSON NULL,
  `final_signed_pdf_path` VARCHAR(500) NULL COMMENT 'File PDF hoàn tất có chữ ký Hiệu trưởng (SIGNED_ARCHIVED)',
  `final_pdf_url` VARCHAR(500) NULL,
  `sao_y_pdf_url` VARCHAR(500) NULL DEFAULT NULL COMMENT 'Đường dẫn bản Sao y điện tử đóng dấu góc phải trang 1',

  -- Ghi chú sửa lỗi & Lịch sử tiến trình
  `revision_note` TEXT NULL COMMENT 'Gợi ý chỗ sai cần sửa chữa của Admin khi Trả về sửa lỗi',
  `review_notes` TEXT NULL,
  `timeline_logs` JSON NULL COMMENT 'Mảng lưu lịch sử chuyển trạng thái và timestamp',

  -- Thông tin Quyết định ban hành
  `decision_number` VARCHAR(100) NULL,
  `decision_date` DATE NULL,
  `khcn_signed` TINYINT(1) DEFAULT 0,
  `khcn_signed_at` TIMESTAMP NULL,
  `khtc_signed` TINYINT(1) DEFAULT 0,
  `khtc_signed_at` TIMESTAMP NULL,
  `bgh_signed` TINYINT(1) DEFAULT 0,
  `bgh_signed_at` TIMESTAMP NULL,
  `drive_folder_url` VARCHAR(500) NULL DEFAULT NULL,

  -- Metadata Hồ sơ Lưu trữ Điện tử (Phụ lục VI Nghị định 30/2020/NĐ-CP & Luật Lưu trữ 33/2024/QH15)
  `organ_id` VARCHAR(30) NULL DEFAULT 'CTUMP',
  `file_catalog_id` VARCHAR(50) NULL DEFAULT NULL,
  `file_code` VARCHAR(100) NULL DEFAULT NULL,
  `retention_period` VARCHAR(50) NULL DEFAULT '10 năm',
  `security_level` VARCHAR(20) NULL DEFAULT 'THUONG',
  `priority_level` VARCHAR(20) NULL DEFAULT 'THUONG',
  `page_amount` INT NULL DEFAULT 0,
  `language_code` VARCHAR(10) NULL DEFAULT 'VN',
  `autograph_note` TEXT NULL,
  `signature_mode` VARCHAR(40) NULL DEFAULT NULL,
  `signature_verified` TINYINT(1) NOT NULL DEFAULT 0,
  `archive_sha256` VARCHAR(64) NULL DEFAULT NULL,
  `archived_package_path` VARCHAR(500) NULL DEFAULT NULL,

  `submitted_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `reviewed_at` TIMESTAMP NULL,
  `faculty_signed_at` TIMESTAMP NULL,
  `completed_at` TIMESTAMP NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dossier_code` (`code`),
  KEY `fk_dossier_user` (`user_id`),
  KEY `fk_dossier_tmpl` (`template_id`),
  KEY `fk_dossier_dept` (`department_id`),
  KEY `idx_dossier_status` (`status`),
  KEY `idx_dossier_user_created` (`user_id`, `created_at`),
  KEY `idx_dossier_email_created` (`applicant_email`, `created_at`),
  KEY `idx_dossier_status_created` (`status`, `created_at`),
  CONSTRAINT `fk_dossier_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_dossier_tmpl` FOREIGN KEY (`template_id`) REFERENCES `document_templates` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_dossier_dept` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. BẢNG LỊCH SỬ PHIÊN BẢN (dossier_versions)
CREATE TABLE IF NOT EXISTS `dossier_versions` (
  `id` VARCHAR(50) NOT NULL,
  `dossier_id` VARCHAR(50) NOT NULL,
  `version_number` INT NOT NULL,
  `form_data` JSON NOT NULL,
  `generated_docx_path` VARCHAR(500) NULL,
  `generated_pdf_path` VARCHAR(500) NULL,
  `edited_by_id` VARCHAR(50) NOT NULL,
  `edited_by_name` VARCHAR(150) NOT NULL,
  `change_summary` TEXT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dossier_version` (`dossier_id`, `version_number`),
  KEY `fk_ver_dossier` (`dossier_id`),
  CONSTRAINT `fk_ver_dossier` FOREIGN KEY (`dossier_id`) REFERENCES `dossiers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. BẢNG TỆP ĐÍNH KÈM & MINH CHỨNG (attachments)
CREATE TABLE IF NOT EXISTS `attachments` (
  `id` VARCHAR(50) NOT NULL,
  `dossier_id` VARCHAR(50) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `file_path` VARCHAR(255) NOT NULL,
  `file_url` VARCHAR(255) NOT NULL,
  `file_type` ENUM('TO_TRINH_DOCX', 'KE_HOACH_DOCX', 'PRECHECK_PDF', 'FACULTY_SIGNED_PDF', 'EVIDENCE', 'FINAL_DECISION_PDF') NOT NULL DEFAULT 'EVIDENCE',
  `file_size` VARCHAR(50) NULL,
  `uploaded_by` VARCHAR(50) NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_attach_dossier` (`dossier_id`),
  CONSTRAINT `fk_attach_dossier` FOREIGN KEY (`dossier_id`) REFERENCES `dossiers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. BẢNG NHẬT KÝ KIỂM TOÁN (audit_logs)
CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` VARCHAR(50) NOT NULL,
  `dossier_id` VARCHAR(50) NOT NULL,
  `actor_id` VARCHAR(50) NOT NULL,
  `actor_name` VARCHAR(150) NOT NULL,
  `actor_role` VARCHAR(50) NOT NULL,
  `action` VARCHAR(50) NOT NULL,
  `from_status` VARCHAR(50) NULL,
  `to_status` VARCHAR(50) NULL,
  `notes` TEXT NULL,
  `metadata` JSON NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `fk_audit_dossier` (`dossier_id`),
  CONSTRAINT `fk_audit_dossier` FOREIGN KEY (`dossier_id`) REFERENCES `dossiers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. BẢNG NHẬT KÝ THÔNG BÁO EMAIL TỰ ĐỘNG (email_notifications)
CREATE TABLE IF NOT EXISTS `email_notifications` (
  `id` VARCHAR(50) NOT NULL,
  `dossier_id` VARCHAR(50) NULL,
  `recipient_email` VARCHAR(150) NOT NULL,
  `recipient_name` VARCHAR(150) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `content` TEXT NOT NULL,
  `step_name` VARCHAR(100) NOT NULL,
  `status` ENUM('SENT', 'PENDING', 'FAILED') DEFAULT 'SENT',
  `sent_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `fk_email_dossier` (`dossier_id`),
  CONSTRAINT `fk_email_dossier` FOREIGN KEY (`dossier_id`) REFERENCES `dossiers` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. BẢNG CHÍNH SÁCH BẢO VỆ DỮ LIỆU CÁ NHÂN (privacy_policies - Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP)
CREATE TABLE IF NOT EXISTS `privacy_policies` (
  `id` VARCHAR(50) NOT NULL,
  `version` VARCHAR(30) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `content_md` MEDIUMTEXT NOT NULL,
  `effective_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_policy_version` (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. BẢNG BẰNG CHỨNG SỰ ĐỒNG Ý CỦA CHỦ THỂ DỮ LIỆU (user_consents - Điều 9 Luật 91/2025/QH15)
CREATE TABLE IF NOT EXISTS `user_consents` (
  `id` VARCHAR(50) NOT NULL,
  `user_id` VARCHAR(50) NOT NULL,
  `policy_version` VARCHAR(30) NOT NULL,
  `purpose_code` VARCHAR(80) NOT NULL,
  `granted` TINYINT(1) NOT NULL DEFAULT 1,
  `granted_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `withdrawn_at` TIMESTAMP NULL DEFAULT NULL,
  `ip_address` VARCHAR(45) NULL,
  `user_agent` VARCHAR(500) NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_consent_user_purpose` (`user_id`, `purpose_code`),
  CONSTRAINT `fk_consent_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. BẢNG YÊU CẦU THỰC THI QUYỀN CHỦ THỂ DỮ LIỆU - DSAR (data_subject_requests - SLA NĐ 356/2025/NĐ-CP)
CREATE TABLE IF NOT EXISTS `data_subject_requests` (
  `id` VARCHAR(50) NOT NULL,
  `user_id` VARCHAR(50) NOT NULL,
  `requester_email` VARCHAR(150) NOT NULL,
  `requester_name` VARCHAR(150) NOT NULL,
  `request_type` ENUM('ACCESS_EXPORT', 'RECTIFY', 'ERASURE', 'RESTRICT', 'WITHDRAW_CONSENT', 'OBJECT') NOT NULL,
  `status` ENUM('PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED_LEGAL_HOLD') NOT NULL DEFAULT 'PENDING',
  `details` TEXT NULL,
  `has_third_party` TINYINT(1) NOT NULL DEFAULT 0,
  `extended_once` TINYINT(1) NOT NULL DEFAULT 0,
  `extension_reason` TEXT NULL,
  `requested_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `ack_due_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `resolve_due_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `acknowledged_at` TIMESTAMP NULL DEFAULT NULL,
  `resolved_at` TIMESTAMP NULL DEFAULT NULL,
  `handler_id` VARCHAR(50) NULL,
  `handler_name` VARCHAR(150) NULL,
  `resolution_note` TEXT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_dsar_user` (`user_id`),
  KEY `idx_dsar_status_due` (`status`, `resolve_due_at`),
  CONSTRAINT `fk_dsar_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. BẢNG SỰ CỐ VI PHẠM DỮ LIỆU CÁ NHÂN - MẪU 08 / 72 GIỜ (security_incidents - Điều 28 NĐ 356/2025/NĐ-CP)
CREATE TABLE IF NOT EXISTS `security_incidents` (
  `id` VARCHAR(50) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `severity` ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL') NOT NULL DEFAULT 'HIGH',
  `detected_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `occurred_at` TIMESTAMP NULL DEFAULT NULL,
  `incident_location` VARCHAR(255) NULL DEFAULT NULL,
  `data_category` ENUM('BASIC', 'SENSITIVE', 'MIXED') NOT NULL DEFAULT 'BASIC',
  `report_deadline_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `incident_nature` TEXT NOT NULL,
  `affected_data_types` JSON NOT NULL,
  `estimated_subjects` INT NOT NULL DEFAULT 0,
  `consequences` TEXT NULL,
  `containment_measures` TEXT NULL,
  `contact_point` VARCHAR(255) NULL,
  `delay_reason` TEXT NULL,
  `legal_representative` VARCHAR(150) NULL DEFAULT NULL,
  `attachments_note` TEXT NULL,
  `reported_a05_at` TIMESTAMP NULL DEFAULT NULL,
  `notified_subjects_at` TIMESTAMP NULL DEFAULT NULL,
  `status` ENUM('OPEN', 'CONTAINED', 'REPORTED', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  `created_by` VARCHAR(50) NOT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_incident_status_deadline` (`status`, `report_deadline_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 13. BẢNG DANH MỤC HỒ SƠ NĂM (file_catalogs - Phụ lục V Nghị định 30/2020/NĐ-CP)
CREATE TABLE IF NOT EXISTS `file_catalogs` (
  `id` VARCHAR(50) NOT NULL,
  `organ_id` VARCHAR(30) NOT NULL DEFAULT 'CTUMP',
  `year` INT NOT NULL,
  `catalog_code` VARCHAR(50) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `retention_period` VARCHAR(50) NOT NULL DEFAULT '10 năm',
  `department_code` VARCHAR(50) NULL DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_catalog_year` (`organ_id`, `year`, `catalog_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 14. BẢNG SỔ ĐĂNG KÝ VĂN BẢN ĐI (outgoing_document_registry - Điều 15 & Điều 16 NĐ 30/2020/NĐ-CP)
CREATE TABLE IF NOT EXISTS `outgoing_document_registry` (
  `id` VARCHAR(50) NOT NULL,
  `dossier_id` VARCHAR(50) NOT NULL,
  `year` INT NOT NULL,
  `doc_type` ENUM('TTr', 'KH', 'QD', 'TB', 'CV', 'SY') NOT NULL DEFAULT 'QD',
  `organ_code` VARCHAR(30) NOT NULL DEFAULT 'ĐHYDCT',
  `seq_number` INT NOT NULL,
  `formatted_number` VARCHAR(60) NOT NULL,
  `issued_date` DATE NOT NULL,
  `subject` VARCHAR(500) NOT NULL,
  `signer_name` VARCHAR(150) NOT NULL,
  `signer_position` VARCHAR(150) NOT NULL DEFAULT 'HIỆU TRƯỞNG',
  `recipient_places` TEXT NULL,
  `security_level` ENUM('THUONG', 'MAT', 'TOI_MAT') NOT NULL DEFAULT 'THUONG',
  `priority_level` ENUM('THUONG', 'KHAN', 'THUONG_KHAN', 'HOA_TOC') NOT NULL DEFAULT 'THUONG',
  `page_count` INT NOT NULL DEFAULT 1,
  `registered_by` VARCHAR(50) NOT NULL,
  `registered_by_name` VARCHAR(150) NOT NULL,
  `notes` TEXT NULL,
  `registered_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_registry_seq` (`year`, `doc_type`, `organ_code`, `seq_number`),
  KEY `idx_reg_dossier` (`dossier_id`),
  CONSTRAINT `fk_reg_dossier` FOREIGN KEY (`dossier_id`) REFERENCES `dossiers` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 15. BẢNG NHẬT KÝ AN NINH BẤT BIẾN CÓ CHUỖI BĂM SHA-256 (security_audit_logs - Luật ANM 116 & ISO 27001 A.8.15)
CREATE TABLE IF NOT EXISTS `security_audit_logs` (
  `id` VARCHAR(50) NOT NULL,
  `request_id` VARCHAR(64) NULL DEFAULT NULL,
  `ip_address` VARCHAR(45) NULL DEFAULT NULL,
  `user_agent` VARCHAR(500) NULL DEFAULT NULL,
  `actor_id` VARCHAR(50) NULL DEFAULT NULL,
  `actor_email` VARCHAR(150) NULL DEFAULT NULL,
  `actor_role` VARCHAR(50) NULL DEFAULT NULL,
  `event_type` VARCHAR(80) NOT NULL,
  `resource_type` VARCHAR(60) NULL DEFAULT NULL,
  `resource_id` VARCHAR(100) NULL DEFAULT NULL,
  `outcome` ENUM('SUCCESS', 'FAILURE', 'DENIED') NOT NULL DEFAULT 'SUCCESS',
  `metadata` JSON NULL,
  `prev_hash` VARCHAR(64) NOT NULL,
  `entry_hash` VARCHAR(64) NOT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_sec_audit_time` (`created_at`),
  KEY `idx_sec_audit_event` (`event_type`, `outcome`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 16. BẢNG PHIÊN REFRESH TOKEN XOAY VÒNG & PHÁT HIỆN DÙNG LẠI (auth_sessions - ISO 27001 A.8.5)
CREATE TABLE IF NOT EXISTS `auth_sessions` (
  `id` VARCHAR(50) NOT NULL,
  `user_id` VARCHAR(50) NOT NULL,
  `family_id` VARCHAR(50) NOT NULL,
  `refresh_token_hash` VARCHAR(64) NOT NULL,
  `is_revoked` TINYINT(1) NOT NULL DEFAULT 0,
  `replaced_by` VARCHAR(50) NULL DEFAULT NULL,
  `ip_address` VARCHAR(45) NULL DEFAULT NULL,
  `user_agent` VARCHAR(500) NULL DEFAULT NULL,
  `expires_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refresh_hash` (`refresh_token_hash`),
  KEY `idx_session_user_family` (`user_id`, `family_id`),
  CONSTRAINT `fk_session_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 17. BẢNG XÁC THỰC ĐA YẾU TỐ MFA TOTP (user_mfa - RFC 6238 & ISO 27001 A.8.5)
CREATE TABLE IF NOT EXISTS `user_mfa` (
  `user_id` VARCHAR(50) NOT NULL,
  `totp_secret_enc` VARCHAR(500) NOT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `recovery_codes_hash` JSON NULL,
  `last_used_step` BIGINT NULL DEFAULT NULL,
  `verified_at` TIMESTAMP NULL DEFAULT NULL,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_mfa_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 18. BẢNG MÃ OTP KHÔI PHỤC MẬT KHẨU BỀN VỮNG (password_reset_otps - Thay thế in-memory Map)
CREATE TABLE IF NOT EXISTS `password_reset_otps` (
  `email` VARCHAR(150) NOT NULL,
  `user_id` VARCHAR(50) NOT NULL,
  `code_hash` VARCHAR(64) NOT NULL,
  `attempts` INT NOT NULL DEFAULT 0,
  `expires_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`email`),
  KEY `idx_otp_expires` (`expires_at`),
  CONSTRAINT `fk_otp_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===================================================================================
-- DỮ LIỆU KHỞI TẠO DANH MỤC CỐT LÕI (KHÔNG CHỨA HỒ SƠ NHÁP/TEST RÁC)
-- ===================================================================================

INSERT IGNORE INTO `departments` (`id`, `code`, `name`, `short_name`, `dean_name`, `email`, `phone`) VALUES
('dept-y', 'khoa_y', 'Khoa Y', 'KY', 'PGS.TS.BS. Trưởng Khoa Y', 'khoay@ctump.edu.vn', '0292.3831.501'),
('dept-duoc', 'khoa_duoc', 'Khoa Dược', 'KD', 'PGS.TS. Trưởng Khoa Dược', 'khoaduoc@ctump.edu.vn', '0292.3831.502'),
('dept-rhm', 'khoa_rhm', 'Khoa Răng Hàm Mặt', 'KRHM', 'TS. Trưởng Khoa Răng Hàm Mặt', 'khoarhm@ctump.edu.vn', '0292.3831.503'),
('dept-ytcc', 'khoa_ytcc', 'Khoa Y tế Công cộng', 'KYTCC', 'TS. Trưởng Khoa Y tế Công cộng', 'khoaytcc@ctump.edu.vn', '0292.3831.504'),
('dept-dd', 'khoa_dd', 'Khoa Điều dưỡng & KTYH', 'KDD', 'TS. Trưởng Khoa Điều dưỡng', 'khoadieuduong@ctump.edu.vn', '0292.3831.505'),
('dept-khcn', 'phong_khcn', 'Phòng Khoa học Công nghệ & HTQT', 'PKHCN', 'TS. Trưởng phòng KH&CN', 'khcn@ctump.edu.vn', '0292.3831.531'),
('dept-khtc', 'phong_khtc', 'Phòng Kế hoạch Tài chính', 'PKHTC', 'ThS. Trưởng phòng KHTC', 'khtc@ctump.edu.vn', '0292.3831.532'),
('dept-bgh', 'ban_giam_hieu', 'Ban Giám hiệu (Hiệu trưởng)', 'BGH', 'GS.TS. Hiệu trưởng CTUMP', 'bgh@ctump.edu.vn', '0292.3831.500');

INSERT IGNORE INTO `document_templates` (`id`, `code`, `title`, `category`, `description`, `version`, `file_name`, `is_active`) VALUES
('tmpl-cgcn-1a', 'Mẫu 1a-TT.CGCN', 'Tờ trình về việc chuyển giao tri thức từ kết quả đề tài nghiên cứu', 'Đào tạo & Tri thức', 'Tờ trình trình Ban Giám hiệu Trường Đại học Y Dược Cần Thơ xin phê duyệt chuyển giao tri thức vào giảng dạy, tập huấn.', '2026.1', 'mau_1a_chuan.docx', 1),
('tmpl-cgcn-2a', 'Mẫu 2a-KH.CGCN', 'Kế hoạch tổ chức chuyển giao công nghệ trong trường', 'Khoa học Công nghệ', 'Kế hoạch chi tiết về nhân sự, hội thảo, kinh phí và rủi ro chuyển giao công nghệ ứng dụng.', '2026.1', 'mau_2a_chuan.docx', 1),
('tmpl-cgcn-1b', 'Mẫu 1b-TT.CGCN', 'Tờ trình chuyển giao công nghệ cho đối tác ngoài trường không lợi nhuận', 'Khoa học Công nghệ', 'Tờ trình chuyển giao công nghệ cho đối tác ngoài trường không lợi nhuận', '2026.1', 'mau_1b_chuan.docx', 1),
('tmpl-cgcn-2b', 'Mẫu 2b-KH.CGCN', 'Kế hoạch chuyển giao công nghệ cho đối tác ngoài trường không lợi nhuận', 'Khoa học Công nghệ', 'Kế hoạch chuyển giao công nghệ cho đối tác ngoài trường không lợi nhuận', '2026.1', 'mau_2b_chuan.docx', 1),
('tmpl-cgcn-1c', 'Mẫu 1c-TT.CGCN', 'Tờ trình thực hiện dịch vụ khoa học công nghệ cho đối tác ngoài trường', 'Khoa học Công nghệ', 'Tờ trình thực hiện dịch vụ khoa học công nghệ cho đối tác ngoài trường', '2026.1', 'mau_1c_chuan.docx', 1),
('tmpl-cgcn-2c', 'Mẫu 2c-KH.CGCN', 'Kế hoạch thực hiện dịch vụ khoa học công nghệ cho đối tác ngoài trường', 'Khoa học Công nghệ', 'Kế hoạch thực hiện dịch vụ khoa học công nghệ cho đối tác ngoài trường', '2026.1', 'mau_2c_chuan.docx', 1),
  ('tmpl-cgcn-1d', 'Mẫu 1d-TT.CGCN', 'Tờ trình chuyển giao công nghệ xuống bệnh viện trường', 'Khoa học Công nghệ', 'Tờ trình chuyển giao công nghệ xuống bệnh viện trường', '2026.1', 'mau_1d_chuan.docx', 1),
('tmpl-cgcn-2d', 'Mẫu 2d-KH.CGCN', 'Kế hoạch chuyển giao công nghệ xuống bệnh viện trường', 'Khoa học Công nghệ', 'Kế hoạch chuyển giao công nghệ xuống bệnh viện trường', '2026.1', 'mau_2d_chuan.docx', 1);

INSERT IGNORE INTO `privacy_policies` (`id`, `version`, `title`, `content_md`, `is_active`) VALUES
('pol-2026-1', '2026.1', 'Chính sách Bảo vệ Dữ liệu Cá nhân — CTUMP DocuGov', 'Hệ thống Quản lý Hồ sơ Chuyển giao Công nghệ (CTUMP DocuGov) thu thập và xử lý dữ liệu cá nhân cơ bản (họ tên, chức danh, đơn vị công tác, số điện thoại, email công vụ, chữ ký trên hồ sơ hành chính) nhằm mục đích xác thực tài khoản nội bộ, lập và thẩm định hồ sơ chuyển giao công nghệ, gửi thông báo tiến trình xử lý và lưu trữ hồ sơ theo quy định pháp luật về văn thư – lưu trữ (Nghị định 30/2020/NĐ-CP, Luật Lưu trữ 2024). Chủ thể dữ liệu có đầy đủ các quyền được biết, đồng ý, rút lại sự đồng ý, xem/xuất dữ liệu, chỉnh sửa, hạn chế xử lý và yêu cầu xóa dữ liệu theo Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 và Nghị định 356/2025/NĐ-CP (thời hạn phản hồi tối đa 02 ngày làm việc; cung cấp/chỉnh sửa trong 10 ngày; xóa/ẩn danh trong 20 ngày trừ trường hợp pháp luật lưu trữ yêu cầu bảo quản). Không nhập thông tin bệnh án hoặc dữ liệu sức khỏe nhạy cảm của người bệnh vào biểu mẫu hành chính.', 1);

INSERT IGNORE INTO `file_catalogs` (`id`, `organ_id`, `year`, `catalog_code`, `title`, `retention_period`, `department_code`, `is_active`) VALUES
('cat-2026-khcn-01', 'CTUMP', 2026, 'KHCN.01', 'Hồ sơ chuyển giao tri thức nội bộ vào giảng dạy và đào tạo trong trường', '10 năm', 'KHCN', 1),
('cat-2026-khcn-02', 'CTUMP', 2026, 'KHCN.02', 'Hồ sơ chuyển giao công nghệ cho bệnh viện trường và đối tác không lợi nhuận', '20 năm', 'KHCN', 1),
('cat-2026-khcn-03', 'CTUMP', 2026, 'KHCN.03', 'Hồ sơ thực hiện dịch vụ KH&CN, thương mại hóa và sở hữu trí tuệ', 'Vĩnh viễn', 'KHCN', 1);

-- 3.4. Hồ sơ mẫu: Đã xóa để hệ thống bắt đầu với CSDL sạch
