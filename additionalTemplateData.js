// Bind the six supplied Word files to the existing form. No new input fields or
// workflow states are introduced; source-only fields stay empty unless provided.
export function additionalTemplateData(prepared, raw, key, signatureConfig) {
  const config = signatureConfig || raw._signatureConfig || {};
  const defaults = {
    '1b':['Phòng KH&CN'], '2b':['Phòng KH&CN'],
    '1c':['Phòng KH&CN','Phòng TCKT','TTDV&ĐTTNCXH'],
    '2c':['Phòng KH&CN','Phòng TCKT','Phòng QTTB','TTDV&DTTNCXH','Văn Phòng'],
    '1d':['Phòng KHTH của Bệnh viện Trường','Phòng KH&CN','Phòng TCKT'],
    '2d':['Phòng KHTH của Bệnh viện Trường','Phòng KH&CN','Phòng TCKT'],
  }[key] || [];
  const departments = Array.isArray(config.departments) ? config.departments : defaults;
  const signatureSlots = Object.fromEntries(defaults.map((_,index) => [
    `phong_ban_ky_${index+1}`,
    index === defaults.length-1 ? departments.slice(index).join('\n\n\n') : departments[index] || '',
  ]));
  const deptSigners = config.departmentSigners || {};
  const signerSlots = Object.fromEntries(defaults.map((_, index) => {
    const deptName = index === defaults.length - 1 ? departments[index] : departments[index];
    return [`nguoi_ky_phong_ban_${index + 1}`, deptName ? String(deptSigners[deptName] || '').trim() : ''];
  }));
  const recipients = config.recipients || [
    prepared.noi_nhan_don_vi || prepared.ten_don_vi || '',
    'VP; TCKT',
    'TTDV&ĐTTNCXH',
    'Lưu: VT, KHCN.',
  ];
  return {
    ...prepared,
    ...signatureSlots,
    ...signerSlots,
    don_vi_chu_quan: raw.don_vi_chu_quan || prepared.don_vi_chu_quan || prepared.don_vi_uppercase || '',
    truong_don_vi_nhan: raw.receiver_manager || raw.truong_don_vi_nhan || prepared.truong_don_vi_nhan || '',
    chuc_danh_nguoi_trinh: raw.signer_title || 'Trưởng bộ môn/đơn vị',
    chuc_danh_bgh: config.rectorRole || prepared.chuc_danh_bgh || 'HIỆU TRƯỞNG',
    nguoi_ky_bgh: config.rectorSignerName || prepared.nguoi_ky_bgh || '',
    noi_nhan_bo_sung: Array.isArray(recipients) ? recipients.map(item => String(item).trim()).filter(Boolean).map(item => item.startsWith('-') ? item : `- ${item}`).join('\n') : String(recipients),
    completion_date: raw.completion_date || prepared.thoi_gian || '',
    acceptance_date: raw.acceptance_date || '',
    service_description: raw.service_description || '',
    service_schedule: Array.isArray(raw.service_schedule) && raw.service_schedule.length ? raw.service_schedule : [{}],
    acceptance_council: Array.isArray(raw.acceptance_council) && raw.acceptance_council.length ? raw.acceptance_council : [{}],
    so_la_ma_rui_ro: key === '2c' ? 'XI' : prepared.so_la_ma_rui_ro,
    so_muc_rui_ro: key === '2c' ? '11' : prepared.so_muc_rui_ro,
  };
}
