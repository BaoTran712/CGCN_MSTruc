import { dossierRepository } from '../repositories/dossierRepository.js';
import { ApiResponse } from '../dtos/apiResponse.js';
import { canViewInstitutionalDossiers } from './authMiddleware.js';

export function ownsDossier(user, dossier) {
  return String(dossier.user_id || dossier.createdBy?.id) === String(user.id) ||
    String(dossier.applicant_email || dossier.createdBy?.email || '').toLowerCase() === String(user.email).toLowerCase();
}
export function isDepartmentHeadForDossier(user, dossier) {
  if (!user || String(user.role || '').trim().toUpperCase() !== 'DEPT_HEAD') return false;
  const userDeptId = String(user.departmentId || user.department_id || '').trim();
  const dosDeptId = String(dossier?.department_id || '').trim();
  if (userDeptId && dosDeptId && userDeptId === dosDeptId) return true;
  const userDept = String(user.department || '').trim().toLowerCase();
  const dosDept = String(dossier?.department_name || dossier?.createdBy?.department || '').trim().toLowerCase();
  return Boolean(userDept && dosDept && userDept === dosDept);
}
export async function requireDossierAccess(req, res, next, id) {
  try {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) return ApiResponse.error('Không tìm thấy hồ sơ.', 404).send(res);
    if (!canViewInstitutionalDossiers(req.user) && !ownsDossier(req.user, dossier) && !isDepartmentHeadForDossier(req.user, dossier)) {
      return ApiResponse.error('Bạn không có quyền truy cập hồ sơ này.', 403).send(res);
    }
    req.dossier = dossier;
    req.params.id = dossier.id;
    next();
  } catch (error) { next(error); }
}
