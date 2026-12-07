import { emailRepository } from '../repositories/emailRepository.js';
import { enqueueEmail } from './mailQueue.js';
import { config } from '../utils/config.js';
import { verifyWorkflowSmtp } from '../utils/mailer.js';
import { getSmtpReadiness } from '../utils/smtpConfig.js';
import { privacyService } from './privacyService.js';

/**
 * Tạo template HTML chuẩn thương hiệu Đại học Y Dược Cần Thơ (CTUMP DocuGov)
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildHtmlEmail({
  recipientName,
  stepName,
  subject,
  content,
  actionUrl,
  dossierCode,
}) {
  const primaryColor = '#0284c7';
  const rawUrl = String(actionUrl || config.appUrl || '').trim();
  const safeUrl = /^https?:\/\//i.test(rawUrl) ? escapeHtml(rawUrl) : '';
  const safeSubject = escapeHtml(subject || 'Thông báo từ CTUMP DocuGov');
  const safeRecipient = escapeHtml(recipientName || 'Thầy/Cô');
  const safeStep = escapeHtml(stepName || 'Thông báo trạng thái');
  const safeContent = escapeHtml(content);

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeSubject}</title>
  <style>
    body {
      margin: 0;
      padding: 0;
      background-color: #f1f5f9;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      color: #334155;
    }
    .wrapper {
      width: 100%;
      background-color: #f1f5f9;
      padding: 30px 10px;
    }
    .container {
      max-width: 600px;
      margin: 0 auto;
      background-color: #ffffff;
      border-radius: 10px;
      overflow: hidden;
      box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.08);
      border: 1px solid #e2e8f0;
    }
    .header {
      background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%);
      color: #ffffff;
      padding: 26px 20px;
      text-align: center;
    }
    .header h1 {
      margin: 0;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: 0.5px;
      text-transform: uppercase;
    }
    .header p {
      margin: 6px 0 0 0;
      font-size: 13px;
      opacity: 0.92;
    }
    .body {
      padding: 28px 24px;
    }
    .greeting {
      font-size: 15px;
      margin-top: 0;
      margin-bottom: 16px;
      color: #1e293b;
    }
    .step-badge {
      display: inline-block;
      background-color: #e0f2fe;
      color: #0369a1;
      padding: 5px 12px;
      border-radius: 9999px;
      font-size: 12px;
      font-weight: 700;
      margin-bottom: 14px;
      text-transform: uppercase;
      letter-spacing: 0.3px;
    }
    .card {
      background-color: #f8fafc;
      border-left: 4px solid #0284c7;
      border-radius: 6px;
      padding: 16px;
      margin: 16px 0 24px 0;
    }
    .card-content {
      font-size: 14px;
      line-height: 1.65;
      color: #334155;
      white-space: pre-line;
    }
    .cta-container {
      text-align: center;
      margin: 28px 0 20px 0;
    }
    .cta-button {
      display: inline-block;
      background-color: #0284c7;
      color: #ffffff !important;
      text-decoration: none;
      padding: 12px 28px;
      font-size: 14px;
      font-weight: 600;
      border-radius: 6px;
      box-shadow: 0 2px 4px rgba(2, 132, 199, 0.25);
    }
    .footer {
      background-color: #f8fafc;
      border-top: 1px solid #e2e8f0;
      padding: 18px 24px;
      text-align: center;
      font-size: 12px;
      color: #64748b;
      line-height: 1.5;
    }
    .footer strong {
      color: #475569;
    }
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="container">
      <div class="header">
        <h1>TRƯỜNG ĐẠI HỌC Y DƯỢC CẦN THƠ</h1>
        <p>Hệ thống Quản lý Hồ sơ Chuyển giao Công nghệ (CTUMP DocuGov)</p>
      </div>
      <div class="body">
        <p class="greeting">Kính gửi <strong>${safeRecipient}</strong>,</p>
        <span class="step-badge">${safeStep}</span>
        <div class="card">
          <div class="card-content">${safeContent}</div>
        </div>
        ${
          safeUrl
            ? `
        <div class="cta-container">
          <a href="${safeUrl}" class="cta-button" target="_blank" rel="noopener noreferrer">Truy cập Xem Chi Tiết Hồ Sơ</a>
        </div>
        `
            : ''
        }
      </div>
      <div class="footer">
        <p style="margin: 0 0 6px 0;"><strong>Phòng Khoa học Công nghệ & Hợp tác Quốc tế</strong></p>
        <p style="margin: 0 0 8px 0;">Trường Đại học Y Dược Cần Thơ — Số 179, đường Nguyễn Văn Cừ, P. An Khánh, Q. Ninh Kiều, TP. Cần Thơ</p>
        <p style="margin: 0; font-size: 11px; color: #94a3b8;">Email này được gửi tự động từ hệ thống. Vui lòng không trả lời trực tiếp email này.</p>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export const emailService = {
  // Lấy danh sách email đã gửi (toàn bộ hoặc theo dossierId)
  async getAll(dossierId = null) {
    const logs = dossierId ? await emailRepository.findByDossierId(dossierId) : await emailRepository.findAll();
    const readiness = getSmtpReadiness(config.smtp, config.mailDisabled);
    return logs.map(log => ({ ...log, delivery_issue: log.status === 'PENDING' && !readiness.ready ? readiness.message : log.last_error || null }));
  },

  /**
   * Kiểm tra kết nối SMTP Transporter
   */
  async verifyConnection() {
    return verifyWorkflowSmtp();
  },

  /**
   * Gửi thông báo Email qua SMTP có hỗ trợ attachments và lưu nhật ký vào database
   * @param {Object} options
   * @param {string} options.dossierId - ID hồ sơ
   * @param {string} options.recipientEmail - Email người nhận
   * @param {string} options.recipientName - Tên người nhận
   * @param {string} options.subject - Tiêu đề email
   * @param {string} options.content - Nội dung thông báo
   * @param {string} options.stepName - Tên bước quy trình
   * @param {Array} [options.attachments] - Danh sách tệp đính kèm
   * @param {string} [options.actionUrl] - Đường dẫn xem hồ sơ
   * @param {string} [options.dossierCode] - Mã hồ sơ CGCN
   */
  async sendEmail({
    dossierId,
    recipientEmail,
    recipientName,
    subject,
    content,
    stepName,
    attachments = [],
    actionUrl,
    dossierCode,
    bypassConsent = false,
  }) {
    const targetEmail=(recipientEmail||'').trim();
    if(!targetEmail) return null;
    if (!bypassConsent && await privacyService.hasWithdrawnEmailConsent(targetEmail)) {
      return null;
    }
    const html=typeof content==='string'&&(content.includes('<div')||content.includes('<html'))?content:buildHtmlEmail({recipientName,stepName,subject,content,actionUrl,dossierCode});
    return enqueueEmail({dossierId,recipientEmail:targetEmail,recipientName,subject,content:html,stepName,attachments});
  },
};
