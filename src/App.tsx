import React, { useState, useEffect, Suspense } from 'react';
import {
  ActiveNavTab,
  Application,
  DocumentTemplate,
  PrivacySummary,
} from './types';
import { isAdminUser, isWorkflowStaffUser, canClericalArchiveUser } from './constants';
import { isDynamicTemplate } from './constants/templateVariables';
import { getEffectiveTemplate } from './utils/templateUtils';
import type { TemplatePair } from './utils/templatePairs';
import { getApplicationById, getMyPrivacySummary, type FinalSignedUploadInput } from './services/api';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ToastProvider, useToast } from './contexts/ToastContext';
import { DossierProvider, useDossiers } from './contexts/DossierContext';
import { MainLayout } from './components/layout/MainLayout';
import { LoadingSpinner } from './components/common/LoadingSpinner';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { TemplateDetailModal } from './components/modals/TemplateDetailModal';
import { PrivacyPolicyModal } from './components/modals/PrivacyPolicyModal';
import { FirstLoginSetupModal } from './components/modals/FirstLoginSetupModal';
import { DashboardView } from './pages/DashboardView';
import { TemplatesView } from './pages/TemplatesView';
import { MyDossiersView } from './pages/MyDossiersView';
import { ReviewQueueView } from './pages/ReviewQueueView';
import { ArchivedDossiersView } from './pages/ArchivedDossiersView';
import { LoginPage } from './pages/LoginPage';

const CreateDossierView = React.lazy(() =>
  import('./pages/CreateDossierView').then((m) => ({ default: m.CreateDossierView }))
);
const DynamicDossierFormView = React.lazy(() =>
  import('./pages/DynamicDossierFormView').then((m) => ({ default: m.DynamicDossierFormView }))
);
const DossierDetailView = React.lazy(() =>
  import('./pages/DossierDetailView').then((m) => ({ default: m.DossierDetailView }))
);
const PrivacyCenterView = React.lazy(() =>
  import('./pages/PrivacyCenterView').then((m) => ({ default: m.PrivacyCenterView }))
);
const ClericalRegistryView = React.lazy(() =>
  import('./pages/ClericalRegistryView').then((m) => ({ default: m.ClericalRegistryView }))
);

const TAB_TO_HASH: Record<ActiveNavTab, string> = {
  dashboard: '#/dashboard',
  templates: '#/templates',
  create_dossier: '#/create',
  my_dossiers: '#/my-dossiers',
  archived_dossiers: '#/archived',
  pending_approval: '#/review-queue',
  clerical_registry: '#/clerical',
  privacy_center: '#/settings',
};

const HASH_TO_TAB: Record<string, ActiveNavTab> = {
  dashboard: 'dashboard',
  templates: 'templates',
  create: 'create_dossier',
  'my-dossiers': 'my_dossiers',
  archived: 'archived_dossiers',
  'review-queue': 'pending_approval',
  clerical: 'clerical_registry',
  settings: 'privacy_center',
};

function parseRouteHash(hash: string): { tab?: ActiveNavTab; dossierRef?: string } {
  const clean = String(hash || '').replace(/^#\/?/, '').trim();
  if (!clean) return {};
  const dossierMatch = clean.match(/^dossiers\/(.+)$/i);
  if (dossierMatch) {
    return { dossierRef: decodeURIComponent(dossierMatch[1]) };
  }
  const slug = clean.split('/')[0].toLowerCase();
  if (HASH_TO_TAB[slug]) {
    return { tab: HASH_TO_TAB[slug] };
  }
  return {};
}

function AppContent() {
  const { currentUser, isCheckingSession, login, logout, updateUser } = useAuth();
  const { showToast } = useToast();
  const {
    templates,
    dossiers,
    isLoading,
    loadError,
    reloadAll,
    pendingCount,
    myDossierCount,
    archivedCount,
    saveDraft,
    submitDossier,
    resubmitDossier,
    approveDossier,
    returnDossier,
    adminPrecheck,
    uploadFacultySignature,
    updateSchoolSigning,
    completeDossier,
    updateDossier,
  } = useDossiers();

  const [activeTab, setActiveTab] = useState<ActiveNavTab>(() => parseRouteHash(window.location.hash).tab || 'dashboard');
  const [selectedDossier, setSelectedDossier] = useState<Application | null>(null);
  const [pendingDossierRef, setPendingDossierRef] = useState<string | null>(
    () => parseRouteHash(window.location.hash).dossierRef || null
  );
  const [editingDossier, setEditingDossier] = useState<Application | null>(null);
  const [templateForCreation, setTemplateForCreation] = useState<DocumentTemplate | null>(null);
  const [templateDetailModal, setTemplateDetailModal] = useState<TemplatePair | null>(null);
  const [privacyGateSummary, setPrivacyGateSummary] = useState<PrivacySummary | null>(null);
  const [setupSkipped, setSetupSkipped] = useState(false);

  const isAdmin = isAdminUser(currentUser);
  const isStaff = isWorkflowStaffUser(currentUser);
  const canClerical = isAdmin;

  useEffect(() => {
    if (!currentUser) {
      setSetupSkipped(false);
      return;
    }
    try {
      setSetupSkipped(sessionStorage.getItem(`ctump_setup_skipped:${currentUser.id}`) === '1');
    } catch {
      setSetupSkipped(false);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser) {
      setPrivacyGateSummary(null);
      return;
    }
    let active = true;
    getMyPrivacySummary()
      .then((summary) => {
        if (active && !summary.hasRequiredConsents) {
          setPrivacyGateSummary(summary);
        }
      })
      .catch(() => {
        // Không chặn giao diện nếu máy chủ đang khởi động
      });
    return () => {
      active = false;
    };
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser) return;
    if (!isStaff && activeTab === 'pending_approval') {
      setActiveTab('my_dossiers');
    }
    if (!canClerical && activeTab === 'clerical_registry') {
      setActiveTab('my_dossiers');
    }
  }, [currentUser, isStaff, canClerical, activeTab]);

  // Đồng bộ URL hash cho Back/Forward trình duyệt và deep-link hồ sơ (#/dossiers/CGCN-...)
  useEffect(() => {
    if (!currentUser) return;
    const handleHashChange = () => {
      const parsed = parseRouteHash(window.location.hash);
      if (parsed.dossierRef) {
        setPendingDossierRef(parsed.dossierRef);
      } else if (parsed.tab) {
        setPendingDossierRef(null);
        setSelectedDossier(null);
        setEditingDossier(null);
        setActiveTab(parsed.tab);
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser || !pendingDossierRef) return;
    let active = true;
    const localMatch = dossiers.find(
      (d) => d.id === pendingDossierRef || d.code === pendingDossierRef
    );
    if (localMatch) {
      setSelectedDossier(localMatch);
      setPendingDossierRef(null);
      return;
    }
    getApplicationById(pendingDossierRef)
      .then((detail) => {
        if (!active) return;
        if (detail) {
          setSelectedDossier(detail);
        }
        setPendingDossierRef(null);
      })
      .catch(() => {
        if (active) setPendingDossierRef(null);
      });
    return () => {
      active = false;
    };
  }, [currentUser, pendingDossierRef, dossiers]);

  useEffect(() => {
    if (!currentUser || pendingDossierRef) return;
    const nextHash = selectedDossier
      ? `#/dossiers/${encodeURIComponent(selectedDossier.code || selectedDossier.id)}`
      : TAB_TO_HASH[activeTab] || '#/dashboard';
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
  }, [currentUser, activeTab, selectedDossier, pendingDossierRef]);

  useEffect(() => {
    if(!selectedDossier?.id)return;
    let active=true;
    getApplicationById(selectedDossier.id).then(detail=>{if(active&&detail)setSelectedDossier(detail);}).catch(error=>showToast(error.message,'error'));
    return ()=>{active=false;};
  },[dossiers,selectedDossier?.id]);

  if (isCheckingSession) return <LoadingSpinner />;
  if (!currentUser) {
    return (
      <LoginPage
        onLoginSuccess={(user) => {
          login(user);
          const isUserStaff = isWorkflowStaffUser(user);
          const isSysAdminOnly = String(user.role || '').toUpperCase() === 'SYSTEM_ADMIN';
          setActiveTab(
            isSysAdminOnly
              ? 'clerical_registry'
              : isUserStaff
              ? 'pending_approval'
              : 'my_dossiers'
          );
          showToast(`Đăng nhập thành công: ${user.name}!`);
        }}
      />
    );
  }

  const resolveTemplateForDossier = (dossier: Application): DocumentTemplate => {
    const matched = templates.find(
      (t) =>
        (dossier.templateId && t.id === dossier.templateId) ||
        (dossier.templateCode && t.code === dossier.templateCode)
    );
    return matched || getEffectiveTemplate(dossier);
  };

  const handleCreateWithTemplate = (tmpl: DocumentTemplate) => {
    setTemplateForCreation(tmpl);
    setEditingDossier(null);
    setSelectedDossier(null);
    setActiveTab('create_dossier');
  };

  const handleEditDraft = (dossier: Application) => {
    const tmpl = resolveTemplateForDossier(dossier);
    setTemplateForCreation(tmpl);
    setEditingDossier(dossier);
    setSelectedDossier(null);
    setActiveTab('create_dossier');
  };

  const handleSaveDraft = async (draftDossier: Application) => {
    try {
    const saved = await saveDraft(draftDossier, currentUser);
    showToast(`Đã lưu hồ sơ ${saved.code}!`);
    return saved;

    } catch(error:any) { showToast(error.message || 'Không thể hoàn tất thao tác.','error'); throw error; }
  };

  // BƯỚC 1 & BƯỚC 2B: Nộp đơn & Chuyển hướng ngay sang màn hình "Chi tiết đơn đã gửi"
  const handleSubmitDossier = async (submittedDossier: Application) => {
    try {
    const submitted = await submitDossier(submittedDossier, currentUser);
    setEditingDossier(null);
    setTemplateForCreation(null);
    setSelectedDossier(submitted);
    setActiveTab('my_dossiers');
    const ver = submitted.current_version || submitted.currentVersion || 1;
    showToast(
      `Đã nộp hồ sơ ${submitted.code} (Phiên bản v${ver}) thành công! Đang chờ Admin xét duyệt.`
    );

    } catch(error:any) { showToast(error.message || 'Không thể hoàn tất thao tác.','error'); throw error; }
  };

  // BƯỚC 2B [LUỒNG FALSE]: Chỉnh sửa trực tiếp trên trang Chi tiết đơn & Nộp lại
  const handleResubmitDossier = async (dossierId: string, updatedFormData: Record<string, any>, fullPayload?: Partial<Application>) => {
    try {
    const updated = await resubmitDossier(dossierId, updatedFormData, currentUser, fullPayload);
    setSelectedDossier(updated);
    const ver = updated.current_version || updated.currentVersion || 2;
    showToast(
      `Đã nộp lại hồ sơ ${updated.code} (Phiên bản v${ver})! Đang chờ Admin kiểm tra và duyệt.`
    );
    return updated;

    } catch(error:any) { showToast(error.message || 'Không thể hoàn tất thao tác.','error'); throw error; }
  };

  const handleApproveDossier = async (dossierId: string, comment?: string) => {
    try {
    const approved = await approveDossier(dossierId, comment, currentUser);
    if (selectedDossier?.id === approved.id) {
      setSelectedDossier(approved);
    }
    showToast(`Đã duyệt hợp lệ hồ sơ ${approved.code} và ghi nhận thông báo email kèm PDF.`);

    } catch(error:any) { showToast(error.message || 'Không thể hoàn tất thao tác.','error'); throw error; }
  };

  const handleReturnDossier = async (dossierId: string, reason: string) => {
    try {
    const returned = await returnDossier(dossierId, reason, currentUser);
    if (selectedDossier?.id === returned.id) {
      setSelectedDossier(returned);
    }
    showToast(`Đã trả về sửa lỗi hồ sơ ${returned.code} kèm gợi ý chỗ sai cần sửa chữa.`);

    } catch(error:any) { showToast(error.message || 'Không thể hoàn tất thao tác.','error'); throw error; }
  };

  const handleSignOut = () => {
    logout();
    setSelectedDossier(null);
    setEditingDossier(null);
    setTemplateForCreation(null);
    setActiveTab('dashboard');
    showToast('Đã đăng xuất khỏi hệ thống.');
  };

  const handleAdminPrecheck = async (dossierId: string, isValid: boolean, reviewNotes?: string, targetForm?: '1a' | '2a' | 'both') => {
    try {
      const updated = await adminPrecheck(dossierId, isValid, reviewNotes, currentUser, targetForm);
      if (
        selectedDossier &&
        (selectedDossier.id === updated.id ||
          selectedDossier.code === updated.code ||
          selectedDossier.id === dossierId ||
          selectedDossier.code === dossierId)
      ) {
        setSelectedDossier(updated);
      }
      if (isValid) {
        const ver = updated.current_version || updated.currentVersion || 1;
        showToast(`Đã duyệt hợp lệ hồ sơ ${updated.code} (v${ver}) và ghi nhận thông báo email kèm PDF.`);
      } else {
        showToast(`Đã trả về sửa lỗi hồ sơ ${updated.code} kèm gợi ý sửa chữa.`);
      }
    } catch (err: any) {
      showToast(err.message || 'Lỗi khi xử lý xét duyệt hồ sơ', 'error');
      throw err;
    }
  };

  const handleUploadFacultySignature = async (
    dossierId: string,
    pdfUrl: string,
    evidenceFiles: Array<{ name: string; url: string; size?: string }>
  ) => {
    try {
    const updated = await uploadFacultySignature(dossierId, pdfUrl, evidenceFiles, currentUser);
    if (selectedDossier?.id === updated.id) {
      setSelectedDossier(updated);
    }
    showToast(`Đã tải lên bản ký phòng ban cho hồ sơ ${updated.code} (Trạng thái: Chờ duyệt)!`);

    } catch(error:any) { showToast(error.message || 'Không thể hoàn tất thao tác.','error'); throw error; }
  };

  const handleUpdateSchoolSigning = async (
    dossierId: string,
    flags: { khcnSigned?: boolean; khtcSigned?: boolean; bghSigned?: boolean; note?: string }
  ) => {
    try {
    const updated = await updateSchoolSigning(dossierId, flags, currentUser);
    if (selectedDossier?.id === updated.id) {
      setSelectedDossier(updated);
    }
    showToast(`Đã chuyển hồ sơ ${updated.code} sang trạng thái "Chờ ký Hiệu trưởng"!`);

    } catch(error:any) { showToast(error.message || 'Không thể hoàn tất thao tác.','error'); throw error; }
  };

  const handleCompleteDossier = async (
    dossierId: string,
    decisionNumber: string,
    decisionDate: string,
    finalPdfUrl: FinalSignedUploadInput | undefined
  ) => {
    try {
    const updated = await completeDossier(dossierId, decisionNumber, decisionDate, finalPdfUrl, currentUser);
    if (selectedDossier?.id === updated.id) {
      setSelectedDossier(updated);
    }
    showToast(`Đã xác nhận "Đã ký và lưu trữ" cho hồ sơ ${updated.code} và ghi nhận thông báo email kèm PDF đã ký.`);

    } catch(error:any) { showToast(error.message || 'Không thể hoàn tất thao tác.','error'); throw error; }
  };

  return (
    <MainLayout
      activeTab={activeTab}
      onNavigate={(tab) => {
        setSelectedDossier(null);
        setEditingDossier(null);
        setActiveTab(tab);
      }}
      currentUser={currentUser}
      pendingCount={pendingCount}
      myDossierCount={myDossierCount}
      archivedCount={archivedCount}
      dossiers={dossiers}
      onSelectDossier={(d) => {
        setEditingDossier(null);
        setSelectedDossier(d);
      }}
      onSignOut={handleSignOut}
    >
      {loadError && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{loadError} <button className="underline font-semibold" onClick={() => reloadAll()}>Tải lại</button></div>}
      {isLoading ? (
        <LoadingSpinner />
      ) : selectedDossier ? (
        <Suspense fallback={<LoadingSpinner />}>
          <DossierDetailView
            dossier={selectedDossier}
            template={resolveTemplateForDossier(selectedDossier)}
            currentUser={currentUser}
            onBack={() => setSelectedDossier(null)}
            onEditDossier={(d) => handleEditDraft(d)}
            onResubmitDossier={handleResubmitDossier}
            onAdminPrecheck={handleAdminPrecheck}
            onUploadFacultySignature={handleUploadFacultySignature}
            onUpdateSchoolSigning={handleUpdateSchoolSigning}
            onCompleteDossier={handleCompleteDossier}
            onUpdateDossier={updateDossier}
            onApproveDossier={handleApproveDossier}
            onReturnDossier={handleReturnDossier}
            onNavigate={(tab) => {
              setSelectedDossier(null);
              setActiveTab(tab);
            }}
          />
        </Suspense>
      ) : (
        <Suspense fallback={<LoadingSpinner />}>
          {activeTab === 'dashboard' && (
            <DashboardView
              dossiers={dossiers}
              templates={templates}
              currentUser={currentUser}
              onNavigate={setActiveTab}
              onSelectDossier={(d) => setSelectedDossier(d)}
              onCreateWithTemplate={handleCreateWithTemplate}
            />
          )}

          {activeTab === 'templates' && (
            <TemplatesView
              templates={templates}
              isAdmin={isAdmin}
              onTemplatesChanged={() => reloadAll()}
              onSelectTemplate={handleCreateWithTemplate}
              onViewDetails={(tmpl) => setTemplateDetailModal(tmpl)}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'create_dossier' &&
            (templateForCreation && isDynamicTemplate(templateForCreation) ? (
              <DynamicDossierFormView
                template={templateForCreation}
                currentUser={currentUser}
                editingDossier={editingDossier}
                existingDossiers={dossiers}
                onSaveDraft={handleSaveDraft}
                onSubmitDossier={handleSubmitDossier}
                onCancel={() => {
                  setEditingDossier(null);
                  setTemplateForCreation(null);
                  setActiveTab('my_dossiers');
                }}
                onNavigate={setActiveTab}
              />
            ) : (
              <CreateDossierView
                selectedTemplate={templateForCreation}
                templates={templates}
                currentUser={currentUser}
                editingDossier={editingDossier}
                onSaveDraft={handleSaveDraft}
                onSubmitDossier={handleSubmitDossier}
                onCancel={() => {
                  setEditingDossier(null);
                  setTemplateForCreation(null);
                  setActiveTab('my_dossiers');
                }}
                onNavigate={setActiveTab}
              />
            ))}

          {activeTab === 'my_dossiers' && (
            <MyDossiersView
              dossiers={dossiers}
              currentUser={currentUser}
              onSelectDossier={(d) => setSelectedDossier(d)}
              onEditDraft={handleEditDraft}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'archived_dossiers' && (
            <ArchivedDossiersView
              dossiers={dossiers}
              currentUser={currentUser}
              onSelectDossier={(d) => setSelectedDossier(d)}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'pending_approval' && (
            <ReviewQueueView
              dossiers={dossiers}
              currentUser={currentUser}
              onInspectDossier={(d) => setSelectedDossier(d)}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'clerical_registry' && (
            <ClericalRegistryView
              currentUser={currentUser}
              dossiers={dossiers}
              onDossiersUpdated={() => reloadAll()}
            />
          )}

          {activeTab === 'privacy_center' && (
            <PrivacyCenterView
              currentUser={currentUser}
              onSummaryUpdated={(summary) => {
                if (summary.hasRequiredConsents) {
                  setPrivacyGateSummary(null);
                }
              }}
            />
          )}
        </Suspense>
      )}

      {privacyGateSummary && !privacyGateSummary.hasRequiredConsents && (
        <PrivacyPolicyModal
          isOpen={true}
          mode="consent_gate"
          initialSummary={privacyGateSummary}
          onConsentCompleted={() => {
            setPrivacyGateSummary(null);
            showToast('Đã lưu cài đặt xác nhận bảo mật tài khoản!');
          }}
          onDeclineAndSignOut={() => {
            setPrivacyGateSummary(null);
            handleSignOut();
          }}
        />
      )}

      {(!privacyGateSummary || privacyGateSummary.hasRequiredConsents) &&
        currentUser.hasPassword === false &&
        !setupSkipped && (
          <FirstLoginSetupModal
            isOpen={true}
            currentUser={currentUser}
            onCompleted={(updated) => {
              updateUser({ ...updated, hasPassword: true });
              showToast('Đã hoàn tất thiết lập tên, email thông báo và mật khẩu hệ thống!');
            }}
            onSkipForNow={() => {
              try {
                sessionStorage.setItem(`ctump_setup_skipped:${currentUser.id}`, '1');
              } catch {}
              setSetupSkipped(true);
            }}
          />
        )}

      {templateDetailModal && (
        <TemplateDetailModal
          isOpen={true}
          pair={templateDetailModal}
          onClose={() => setTemplateDetailModal(null)}
          onUseTemplate={(tmpl) => {
            setTemplateDetailModal(null);
            handleCreateWithTemplate(tmpl);
          }}
        />
      )}
    </MainLayout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ToastProvider>
          <DossierProvider>
            <AppContent />
          </DossierProvider>
        </ToastProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
