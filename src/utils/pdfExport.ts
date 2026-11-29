import { authorizedFetch } from '../services/api';
import { saveAs } from 'file-saver';
import { Dossier, WordTemplate } from '../types';
import { API_BASE_URL } from '../config/api.config';
import { isMau2aTemplateOrDossier, getEffectiveTemplate, getTemplateKey } from './templateUtils';

/**
 * Tải xuống trực tiếp file PDF phiên bản mới nhất được sinh đồng bộ từ dữ liệu Web Form trên Backend.
 * Tuyệt đối không dùng HTML/CSS conversion hay tải nhầm thành file .docx.
 */
export async function generateAndDownloadPdf(
  dossier: Dossier,
  template?: WordTemplate,
  customFileName?: string
): Promise<void> {
  const safeCode = (dossier.code || 'CGCN-2026').replace(/[^a-zA-Z0-9_-]/g, '_');
  const ver = dossier.current_version || dossier.currentVersion || 1;
  const isMau2a = isMau2aTemplateOrDossier(dossier, template);
  const selectedTemplate = getEffectiveTemplate(dossier, template);
  const key = getTemplateKey(selectedTemplate)!;
  const fileName = customFileName || `${safeCode}_Mau_${key}_v${ver}.pdf`;

  const specificFormData = isMau2a
    ? { ...(dossier.formData || dossier.form_data || {}), ...(dossier.formData2a || dossier.form_data_2a || {}) }
    : { ...(dossier.formData || dossier.form_data || {}), ...(dossier.formData1a || dossier.form_data_1a || {}) };

  const sigConfig = dossier.signature_config || dossier.signatureConfig || null;

  const effectiveTitle = isMau2a
    ? (specificFormData?.product_name
        ? `Kế hoạch tổ chức chuyển giao công nghệ: “${specificFormData.product_name}”`
        : 'Kế hoạch tổ chức chuyển giao công nghệ trong trường')
    : 'Tờ trình về việc chuyển giao tri thức từ kết quả đề tài nghiên cứu';

  const effectiveCode = selectedTemplate.code;

  try {
    // 1. Gọi Backend API lấy bản PDF chuẩn khớp 100% với dữ liệu formData mới nhất & cấu hình duyệt của Admin
    const response = await authorizedFetch(`${API_BASE_URL}/applications/${encodeURIComponent(dossier.id)}/export-pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        code: dossier.code,
        version: ver,
        formTarget: isMau2a ? '2a' : '1a',
        formData: specificFormData,
        signatureConfig: sigConfig,
        templateTitle: key.endsWith('a') ? effectiveTitle : selectedTemplate.title,
        templateCode: effectiveCode,
        templateId: selectedTemplate.id,
      }),
    });

    if (response.ok) {
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/pdf') || contentType.includes('application/octet-stream')) {
        const blob = await response.blob();
        saveAs(new Blob([blob], { type: 'application/pdf' }), fileName);
        return;
      }
    }
  } catch (err) {
    console.warn('[pdfExport] Lỗi khi gọi POST export-pdf, thử tải từ đường dẫn file đã lưu:', err);
  }

  // 2. Tải trực tiếp từ đường dẫn file PDF tương ứng với từng mẫu (1a hoặc 2a) trên server
  const formSpecificServerUrl = `/uploads/pdf/${dossier.code}-${key}-v${ver}.pdf`;
  const existingUrl =
    !key.endsWith('a') ? formSpecificServerUrl :
    dossier.final_signed_pdf_path ||
    dossier.final_pdf_url ||
    dossier.approved_pdf_path ||
    dossier.generated_pdf_path ||
    dossier.precheck_pdf_url || formSpecificServerUrl;

  if (existingUrl && existingUrl.endsWith('.pdf')) {
    const fullUrl = existingUrl.startsWith('http')
      ? existingUrl
      : `${API_BASE_URL.replace(/\/api$/, '')}${existingUrl}`;
    const res = await authorizedFetch(fullUrl);
    if (res.ok) {
      const blob = await res.blob();
      saveAs(new Blob([blob], { type: 'application/pdf' }), fileName);
      return;
    }
  }

  throw new Error('Không thể tải file PDF. Vui lòng đảm bảo máy chủ Backend đang hoạt động.');
}
