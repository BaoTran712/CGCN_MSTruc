import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Upload,
  FileText,
  Download,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trash2,
  ArrowRight,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  FlaskConical,
  Check,
  Copy,
  BookOpen,
  Plus,
  Files,
  Sparkles,
  FileCheck2,
  Send,
} from 'lucide-react';
import { saveAs } from 'file-saver';
import { WordTemplate, TemplateField } from '../../types';
import {
  buildSuggestedFieldsFromVariables,
  QUICK_FILL_PRESETS,
  isDynamicTemplate,
  vietnameseLabelToVariableKey,
  guessLabelFromContext,
  getStandardVariable,
} from '../../constants/templateVariables';
import {
  API_BASE_URL,
  extractTemplateVariables,
  injectTemplateVariablesDocx,
  uploadDynamicTemplate,
  previewDynamicTemplateDocx,
  TemplateBundleFileSummary,
  DocxParagraphBlock,
  AutoDiffMark,
} from '../../services/api';
import { useToast } from '../../contexts/ToastContext';

interface DynamicTemplateManagerModalProps {
  isOpen: boolean;
  editingTemplate?: WordTemplate | null;
  onClose: () => void;
  onSaved: (saved: WordTemplate) => void | Promise<void>;
  onSavedAndUse?: (saved: WordTemplate) => void;
}

type EditableField = TemplateField & { isNewVar?: boolean };
type WizardStep = 1 | 2 | 3 | 4;

interface FileTaggingDraft {
  fileIndex: number;
  originalFile: File;
  label: string;
  existingVars: string[];
  paragraphs: DocxParagraphBlock[];
  marks: AutoDiffMark[];
}

interface PendingInsertTarget {
  paragraphIndex: number;
  paragraphText: string;
  mode: 'replace' | 'append' | 'after';
  start: number;
  end: number;
  selectedText: string;
}

const BUILTIN_SAMPLE_LIST = [
  { id: 'tmpl-cgcn-1a', label: 'Mẫu 1a (Tờ trình)' },
  { id: 'tmpl-cgcn-2a', label: 'Mẫu 2a (Kế hoạch)' },
  { id: 'tmpl-cgcn-1b', label: 'Mẫu 1b (Sản phẩm)' },
  { id: 'tmpl-cgcn-1c', label: 'Mẫu 1c (Dịch vụ)' },
];

const FIELD_TYPE_OPTIONS: Array<{ value: TemplateField['type']; label: string }> = [
  { value: 'text', label: 'Văn bản ngắn (1 dòng)' },
  { value: 'textarea', label: 'Đoạn văn dài (nhiều dòng)' },
  { value: 'date', label: 'Ngày tháng năm' },
  { value: 'number', label: 'Số / Kinh phí' },
  { value: 'tel', label: 'Số điện thoại' },
  { value: 'email', label: 'Email' },
];

export const DynamicTemplateManagerModal: React.FC<DynamicTemplateManagerModalProps> = ({
  isOpen,
  editingTemplate,
  onClose,
  onSaved,
  onSavedAndUse,
}) => {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<WizardStep>(1);
  const [showDict, setShowDict] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Thông tin chung biểu mẫu
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Biểu mẫu tùy chỉnh');
  const [description, setDescription] = useState('');

  // Raw files chọn ở Bước 1 & Prepared files (đã chèn {ten_bien}) dùng cho Bước 3 & 4
  const [rawFiles, setRawFiles] = useState<File[]>([]);
  const [preparedFiles, setPreparedFiles] = useState<File[]>([]);
  const [fileLabels, setFileLabels] = useState<string[]>([]);
  const [filesSummary, setFilesSummary] = useState<TemplateBundleFileSummary[]>([]);
  const [existingFileName, setExistingFileName] = useState('');
  const [rawVariables, setRawVariables] = useState<string[]>([]);
  const [fields, setFields] = useState<EditableField[]>([]);

  // Bước 2: Thêm biến vào file Word bình thường & Kiểm tra file Word đã chèn biến
  const [taggingDrafts, setTaggingDrafts] = useState<FileTaggingDraft[]>([]);
  const [activeDraftIdx, setActiveDraftIdx] = useState<number>(0);
  const [pendingInsert, setPendingInsert] = useState<PendingInsertTarget | null>(null);
  const [customVarLabel, setCustomVarLabel] = useState<string>('');
  const [customVarKey, setCustomVarKey] = useState<string>('');
  const [editingMarkId, setEditingMarkId] = useState<string | null>(null);
  const [hasDownloadedTaggedCheck, setHasDownloadedTaggedCheck] = useState<boolean>(false);
  const [isDownloadingTagged, setIsDownloadingTagged] = useState<boolean>(false);
  const [isConfirmingTags, setIsConfirmingTags] = useState<boolean>(false);

  // Bước 4: Thử nhập form & tải thử Word kết quả
  const [testFormData, setTestFormData] = useState<Record<string, string>>({});
  const [isPreviewingDocx, setIsPreviewingDocx] = useState(false);
  const [hasTestedWord, setHasTestedWord] = useState(false);

  const [isExtracting, setIsExtracting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setRawFiles([]);
    setPreparedFiles([]);
    setFileLabels([]);
    setFilesSummary([]);
    setRawVariables([]);
    setTaggingDrafts([]);
    setActiveDraftIdx(0);
    setPendingInsert(null);
    setEditingMarkId(null);
    setHasDownloadedTaggedCheck(false);
    setTestFormData({});
    setHasTestedWord(false);
    setShowDict(false);

    if (editingTemplate && isDynamicTemplate(editingTemplate)) {
      setStep(3);
      setCode(editingTemplate.code || '');
      setTitle(editingTemplate.title || '');
      setCategory(editingTemplate.category || 'Biểu mẫu tùy chỉnh');
      setDescription(editingTemplate.description || '');
      setExistingFileName(editingTemplate.fileName || '');
      setFields(
        (editingTemplate.fields || []).map((f) => ({
          ...f,
          isNewVar: false,
        }))
      );
    } else {
      setStep(1);
      setCode('');
      setTitle('');
      setCategory('Biểu mẫu tùy chỉnh');
      setDescription('');
      setExistingFileName('');
      setFields([]);
    }
  }, [isOpen, editingTemplate]);

  if (!isOpen) return null;

  const activeFiles = preparedFiles.length > 0 ? preparedFiles : rawFiles;
  const activeDraft = taggingDrafts[activeDraftIdx] || null;

  const handleCopyTag = (key: string) => {
    const tag = `{${key}}`;
    navigator.clipboard?.writeText(tag).catch(() => { });
    setCopiedKey(key);
    showToast(`Đã sao chép ${tag} — có thể dán trực tiếp vào Word!`);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const pickedList = Array.from(e.target.files || []);
    e.target.value = '';
    if (pickedList.length === 0) return;

    const allowedExts = ['.docx', '.doc', '.docm', '.dotx', '.dot', '.rtf', '.odt'];
    const invalid = pickedList.find(
      (f) => !allowedExts.some((ext) => f.name.toLowerCase().endsWith(ext))
    );
    if (invalid) {
      const msg = `Tệp "${invalid.name}" không đúng định dạng Word (.docx, .doc, .docm, .dotx, .dot, .rtf, .odt).`;
      setErrorMsg(msg);
      showToast(msg, 'error');
      return;
    }

    setErrorMsg(null);
    const nextFiles = [...rawFiles, ...pickedList].slice(0, 10);
    const nextLabels = [
      ...fileLabels,
      ...pickedList.map((f) =>
        f.name
          .replace(/\.(docx|doc|docm|dotx|dot|rtf|odt)$/i, '')
          .replace(/[_-]+/g, ' ')
          .trim()
      ),
    ].slice(0, 10);

    setRawFiles(nextFiles);
    setPreparedFiles([]);
    setFileLabels(nextLabels);
  };

  const handleRemovePickedFile = (idx: number) => {
    setRawFiles((prev) => prev.filter((_, i) => i !== idx));
    setPreparedFiles([]);
    setFileLabels((prev) => prev.filter((_, i) => i !== idx));
  };

  /**
   * Bước 1 -> Phân tích các tệp Word vừa tải lên:
   * - Nếu có bất kỳ tệp nào CHƯA CÓ biến {ten_bien} (hoặc người dùng bấm "Mở bước chèn biến"):
   *   chuyển sang Bước 2 để tự động gợi ý biến + cho phép thêm/sửa biến + tải Word đã chèn biến kiểm tra!
   * - Nếu TẤT CẢ tệp đều đã có sẵn {ten_bien} và người dùng bấm tiếp tục nhanh:
   *   chuyển thẳng sang Bước 3 (vẫn có thể quay lại Bước 2 nếu muốn thêm biến).
   */
  const handleAnalyzeUploadedFiles = async (forceOpenTaggingStep = false) => {
    if (rawFiles.length === 0) {
      const msg = 'Vui lòng chọn ít nhất 1 tệp Word từ máy tính.';
      setErrorMsg(msg);
      showToast(msg, 'error');
      return;
    }
    setErrorMsg(null);
    setIsExtracting(true);
    try {
      const res = await extractTemplateVariables(rawFiles);
      const summaries = res.filesSummary || [];
      setFilesSummary(summaries);

      const drafts: FileTaggingDraft[] = rawFiles.map((file, i) => {
        const sum = summaries[i];
        return {
          fileIndex: i,
          originalFile: file,
          label: fileLabels[i] || sum?.label || `Tệp ${i + 1}`,
          existingVars: sum?.variables || [],
          paragraphs: sum?.paragraphs || (i === 0 ? res.paragraphs || [] : []),
          marks: sum?.autoMarks || (i === 0 ? res.autoMarks || [] : []),
        };
      });
      setTaggingDrafts(drafts);
      setActiveDraftIdx(0);
      setHasDownloadedTaggedCheck(false);

      const firstSuggestedTitle =
        summaries.find((s) => s.suggestedTitle)?.suggestedTitle || res.suggestedTitle || '';
      if (!title.trim()) {
        setTitle(
          rawFiles.length > 1
            ? `Bộ biểu mẫu ${fileLabels[0] || firstSuggestedTitle || 'tùy chỉnh'} (${rawFiles.length} tệp)`
            : firstSuggestedTitle || fileLabels[0] || 'Biểu mẫu mới'
        );
      }
      if (!code.trim()) {
        setCode(`BM-${new Date().getFullYear()}-${Math.floor(10 + Math.random() * 89)}`);
      }

      const anyFileWithoutVars = drafts.some((d) => d.existingVars.length === 0);
      if (forceOpenTaggingStep || anyFileWithoutVars) {
        const totalAutoMarks = drafts.reduce((acc, d) => acc + d.marks.length, 0);
        setStep(2);
        showToast(
          totalAutoMarks > 0
            ? `Đã tự động nhận diện ${totalAutoMarks} vị trí cần chèn biến! Hãy kiểm tra và tải thử file Word đã chèn biến.`
            : 'Tệp chưa có biến — hãy chọn chữ hoặc bấm "+ Chèn biến" trên từng dòng để gắn biến!'
        );
        return;
      }

      // Tất cả tệp đã có sẵn {ten_bien} -> sang thẳng Bước 3 như bình thường
      const vars = res.variables || [];
      setRawVariables(vars);
      setPreparedFiles(rawFiles);
      const suggestedFields = buildSuggestedFieldsFromVariables(vars);
      setFields(suggestedFields);
      setStep(3);
      showToast(
        `Đã quét được ${vars.length} biến từ ${rawFiles.length} tệp Word và tạo sẵn ${suggestedFields.length} mục nhập liệu!`
      );
    } catch (err: any) {
      const msg = err?.message || 'Không thể đọc tệp Word này.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setIsExtracting(false);
    }
  };

  // ==================== CÁC HÀM THAO TÁC Ở BƯỚC 2 (THÊM BIẾN & KIỂM TRA FILE WORD) ====================
  const getAllUsedKeysInDrafts = (): Set<string> => {
    const used = new Set<string>();
    for (const d of taggingDrafts) {
      for (const v of d.existingVars) used.add(v);
      for (const m of d.marks) used.add(m.variableKey);
    }
    return used;
  };

  const handleParagraphMouseUp = (p: DocxParagraphBlock) => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const selectedText = sel.toString();
    if (!selectedText) return;

    const anchorNode = sel.anchorNode;
    const focusNode = sel.focusNode;
    const anchorEl = anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement;
    const focusEl = focusNode instanceof Element ? focusNode : focusNode?.parentElement;
    const container = anchorEl?.closest(`[data-para-idx="${p.index}"]`);
    if (!container || !focusEl?.closest(`[data-para-idx="${p.index}"]`)) return;

    const getOffsetInParagraph = (node: Node | null, offset: number): number => {
      if (!node) return -1;
      const el = node instanceof Element ? node : node.parentElement;
      const segEl = el?.closest('[data-seg-start]');
      if (!segEl || !container.contains(segEl)) return -1;
      const segStart = Number(segEl.getAttribute('data-seg-start'));
      if (!Number.isInteger(segStart)) return -1;
      if (node.nodeType === Node.TEXT_NODE) {
        return segStart + offset;
      }
      let acc = segStart;
      for (let i = 0; i < offset && i < node.childNodes.length; i += 1) {
        acc += (node.childNodes[i].textContent || '').length;
      }
      return acc;
    };

    let start = -1;
    let end = -1;

    const o1 = getOffsetInParagraph(anchorNode, sel.anchorOffset);
    const o2 = getOffsetInParagraph(focusNode, sel.focusOffset);
    if (o1 >= 0 && o2 >= 0 && o1 !== o2) {
      const candidateStart = Math.min(o1, o2);
      const candidateEnd = Math.max(o1, o2);
      if (p.text.slice(candidateStart, candidateEnd) === selectedText) {
        start = candidateStart;
        end = candidateEnd;
      }
    }

    if (start < 0) {
      // Không dùng indexOf cho khoảng trắng thuần để tránh nhảy nhầm sang dấu cách đầu tiên của dòng
      if (!selectedText.trim()) return;
      const idxInPara = p.text.indexOf(selectedText);
      if (idxInPara < 0) return;
      start = idxInPara;
      end = idxInPara + selectedText.length;
    }

    const guessedLabel = guessLabelFromContext(p.text, start, selectedText) || 'Thông tin cần điền';
    const guessedKey = vietnameseLabelToVariableKey(guessedLabel, getAllUsedKeysInDrafts());

    setPendingInsert({
      paragraphIndex: p.index,
      paragraphText: p.text,
      mode: 'replace',
      start,
      end,
      selectedText,
    });
    setCustomVarLabel(guessedLabel);
    setCustomVarKey(guessedKey);
    setEditingMarkId(null);
  };

  const handleStartLineInsert = (p: DocxParagraphBlock, mode: 'append' | 'after') => {
    const guessedLabel =
      guessLabelFromContext(p.text, p.text.length, '') || 'Nội dung bổ sung';
    const guessedKey = vietnameseLabelToVariableKey(guessedLabel, getAllUsedKeysInDrafts());
    setPendingInsert({
      paragraphIndex: p.index,
      paragraphText: p.text,
      mode,
      start: p.text.length,
      end: p.text.length,
      selectedText: '',
    });
    setCustomVarLabel(guessedLabel);
    setCustomVarKey(guessedKey);
    setEditingMarkId(null);
  };

  const handleCommitInsertMark = (chosenKey: string, chosenLabel: string) => {
    if (!pendingInsert || !activeDraft) return;
    const cleanKey = chosenKey
      .trim()
      .replace(/^\{+|\}+$/g, '')
      .replace(/[^a-zA-Z0-9_]/g, '_');
    if (!cleanKey) {
      showToast('Tên biến không hợp lệ.', 'error');
      return;
    }

    const newMark: AutoDiffMark = {
      id: `manual-${pendingInsert.paragraphIndex}-${Date.now()}`,
      paragraphIndex: pendingInsert.paragraphIndex,
      mode: pendingInsert.mode,
      start: pendingInsert.start,
      end: pendingInsert.end,
      originalText: pendingInsert.selectedText,
      variableKey: cleanKey,
      label: chosenLabel.trim() || cleanKey,
    };

    setTaggingDrafts((prev) =>
      prev.map((d, idx) => {
        if (idx !== activeDraftIdx) return d;
        // Nếu chèn replace bị chồng lấn với mark replace cũ trên cùng đoạn thì thay thế mark cũ
        const filtered = d.marks.filter((m) => {
          if (m.paragraphIndex !== newMark.paragraphIndex) return true;
          if (newMark.mode === 'replace' && m.mode === 'replace') {
            return m.end <= newMark.start || m.start >= newMark.end;
          }
          return true;
        });
        return { ...d, marks: [...filtered, newMark] };
      })
    );
    setPendingInsert(null);
    setHasDownloadedTaggedCheck(false);
    window.getSelection()?.removeAllRanges();
    showToast(`Đã chèn biến {${cleanKey}} (${chosenLabel || cleanKey})!`);
  };

  const handleUpdateMarkVariable = (markId: string, nextKey: string, nextLabel?: string) => {
    const cleanKey = nextKey
      .trim()
      .replace(/^\{+|\}+$/g, '')
      .replace(/[^a-zA-Z0-9_]/g, '_');
    if (!cleanKey) return;
    const std = getStandardVariable(cleanKey);
    const preset = QUICK_FILL_PRESETS.find((p) => p.key === cleanKey);
    const resolvedLabel = nextLabel || preset?.label || std?.label || cleanKey;

    setTaggingDrafts((prev) =>
      prev.map((d, idx) =>
        idx !== activeDraftIdx
          ? d
          : {
            ...d,
            marks: d.marks.map((m) =>
              m.id === markId ? { ...m, variableKey: cleanKey, label: resolvedLabel } : m
            ),
          }
      )
    );
    setEditingMarkId(null);
    setHasDownloadedTaggedCheck(false);
  };

  const handleRemoveMark = (markId: string) => {
    setTaggingDrafts((prev) =>
      prev.map((d, idx) =>
        idx !== activeDraftIdx ? d : { ...d, marks: d.marks.filter((m) => m.id !== markId) }
      )
    );
    if (editingMarkId === markId) setEditingMarkId(null);
    setHasDownloadedTaggedCheck(false);
  };

  /**
   * Tải file Word (.docx) ĐÃ CHÈN BIẾN {ten_bien} về máy để cô mở Microsoft Word kiểm tra trực tiếp!
   */
  const handleDownloadTaggedWordForCheck = async () => {
    if (taggingDrafts.length === 0) return;
    setIsDownloadingTagged(true);
    setErrorMsg(null);
    try {
      for (let i = 0; i < taggingDrafts.length; i += 1) {
        const draft = taggingDrafts[i];
        const replacements = draft.marks.map((m) => ({
          paragraphIndex: m.paragraphIndex,
          mode: m.mode,
          start: m.start,
          end: m.end,
          originalText: m.originalText,
          variableKey: m.variableKey,
        }));
        const blob = await injectTemplateVariablesDocx(draft.originalFile, replacements);
        const safeName = (fileLabels[i] || draft.label || `Tep_${i + 1}`).replace(
          /[^a-zA-Z0-9._-]+/g,
          '_'
        );
        saveAs(blob, `Kiem_tra_bien_${safeName}.docx`);
        if (i < taggingDrafts.length - 1) {
          await new Promise((r) => setTimeout(r, 400));
        }
      }
      setHasDownloadedTaggedCheck(true);
      showToast(
        taggingDrafts.length > 1
          ? `Đã tải ${taggingDrafts.length} tệp Word đã chèn biến! Hãy mở kiểm tra, nếu đúng hết bấm "Đã đúng → Tiếp tục".`
          : 'Đã tải tệp Word đã chèn biến! Mở Word kiểm tra các thẻ {ten_bien}, nếu đúng hãy bấm "Đã đúng → Tiếp tục".'
      );
    } catch (err: any) {
      const msg = err?.message || 'Không thể xuất tệp Word đã chèn biến.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setIsDownloadingTagged(false);
    }
  };

  /**
   * Xác nhận file Word đã chèn biến ĐÚNG -> Tạo các đối tượng File .docx đã gắn biến
   * và chuyển thẳng sang Bước 3 (luồng bình thường)!
   */
  const handleConfirmTaggedFilesAndContinue = async () => {
    const totalVarsCount = taggingDrafts.reduce(
      (sum, d) => sum + d.existingVars.length + d.marks.length,
      0
    );
    if (totalVarsCount === 0) {
      const msg =
        'Chưa có biến nào trong tệp Word. Vui lòng bôi đen chỗ cần điền hoặc bấm "+ Chèn biến" trên dòng văn bản trước khi tiếp tục.';
      setErrorMsg(msg);
      showToast(msg, 'error');
      return;
    }

    setIsConfirmingTags(true);
    setErrorMsg(null);
    try {
      const nextPreparedFiles: File[] = [];
      const customLabelMap = new Map<string, string>();

      for (let i = 0; i < taggingDrafts.length; i += 1) {
        const draft = taggingDrafts[i];
        for (const m of draft.marks) {
          if (m.label && !customLabelMap.has(m.variableKey)) {
            customLabelMap.set(m.variableKey, m.label);
          }
        }

        if (draft.marks.length > 0) {
          const replacements = draft.marks.map((m) => ({
            paragraphIndex: m.paragraphIndex,
            mode: m.mode,
            start: m.start,
            end: m.end,
            originalText: m.originalText,
            variableKey: m.variableKey,
          }));
          const blob = await injectTemplateVariablesDocx(draft.originalFile, replacements);
          const baseName = draft.originalFile.name.replace(
            /\.(docx|doc|docm|dotx|dot|rtf|odt)$/i,
            ''
          );
          const taggedFile = new File([blob], `${baseName}.docx`, {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          });
          nextPreparedFiles.push(taggedFile);
        } else {
          nextPreparedFiles.push(draft.originalFile);
        }
      }

      // Quét lại file .docx đã chèn biến bằng đúng luồng chuẩn để đảm bảo khớp 100% với Docxtemplater!
      const verified = await extractTemplateVariables(nextPreparedFiles);
      const vars = verified.variables || [];
      if (vars.length === 0) {
        throw new Error('Không tìm thấy biến hợp lệ sau khi chèn. Vui lòng kiểm tra lại.');
      }

      const suggestedFields = buildSuggestedFieldsFromVariables(vars).map((f) => {
        const customLb = f.name ? customLabelMap.get(f.name) : undefined;
        if (customLb && f.isNewVar) {
          return {
            ...f,
            label: customLb,
            placeholder: `Nhập ${customLb.toLowerCase()}...`,
          };
        }
        return f;
      });

      setPreparedFiles(nextPreparedFiles);
      setRawVariables(vars);
      setFilesSummary(verified.filesSummary || []);
      setFields(suggestedFields);
      setStep(3);
      showToast(
        `Đã xác nhận tệp Word có ${vars.length} biến và chuyển sang bước cấu hình biểu mẫu như bình thường!`
      );
    } catch (err: any) {
      const msg = err?.message || 'Không thể xác nhận tệp Word đã chèn biến.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setIsConfirmingTags(false);
    }
  };

  /**
   * Hiển thị đoạn văn bản ở Bước 2 kèm các chip {ten_bien} trực quan ngay đúng vị trí chèn
   */
  const renderParagraphWithInlineMarks = (p: DocxParagraphBlock, marksOnPara: AutoDiffMark[]) => {
    const replaceMarks = marksOnPara
      .filter((m) => (m.mode || 'replace') === 'replace')
      .sort((a, b) => a.start - b.start);
    const appendMarks = marksOnPara.filter((m) => m.mode === 'append');
    const afterMarks = marksOnPara.filter((m) => m.mode === 'after');

    const renderMarkChip = (m: AutoDiffMark) => (
      <span
        key={m.id}
        onMouseUp={(e) => e.stopPropagation()}
        className="inline-flex items-center gap-1 mx-0.5 px-2 py-0.5 rounded bg-blue-50 border border-[#0F4C81]/40 text-[#0F4C81] font-sans text-xs font-bold align-baseline shadow-2xs"
        title={
          m.originalText
            ? !m.originalText.trim()
              ? `Biến {${m.variableKey}} (${m.label}) — chèn tại khoảng trắng`
              : `Biến {${m.variableKey}} (${m.label}) — thay thế cho "${m.originalText}"`
            : `Biến {${m.variableKey}} (${m.label})`
        }
      >
        <button
          type="button"
          onClick={() => setEditingMarkId(editingMarkId === m.id ? null : m.id)}
          className="hover:underline cursor-pointer font-mono"
        >
          {`{${m.variableKey}}`}
        </button>
        <span className="text-[10px] font-normal text-slate-500 hidden sm:inline">
          ({m.label})
        </span>
        <button
          type="button"
          onClick={() => handleRemoveMark(m.id)}
          className="text-slate-400 hover:text-rose-600 ml-0.5 cursor-pointer"
          title="Gỡ biến này"
        >
          <X className="w-3 h-3" />
        </button>
      </span>
    );

    const renderTextSegment = (segmentText: string, segStart: number, keyPrefix: string) => {
      const parts = segmentText.split(/(\s{2,})/g);
      let localOffset = segStart;
      return parts.map((part, idx) => {
        if (!part) return null;
        const partStart = localOffset;
        localOffset += part.length;
        const isMultiSpace = /^\s{2,}$/.test(part);
        return (
          <span
            key={`${keyPrefix}-${idx}`}
            data-seg-start={partStart}
            className={
              isMultiSpace
                ? 'bg-amber-50/90 border-b border-dashed border-amber-400 rounded-xs'
                : undefined
            }
            title={isMultiSpace ? 'Khoảng trắng trong Word — tô đen để chèn biến' : undefined}
          >
            {part}
          </span>
        );
      });
    };

    const nodes: React.ReactNode[] = [];
    let cursor = 0;
    for (const m of replaceMarks) {
      if (m.start > cursor) {
        nodes.push(...renderTextSegment(p.text.slice(cursor, m.start), cursor, `txt-${cursor}`));
      }
      nodes.push(renderMarkChip(m));
      cursor = Math.max(cursor, m.end);
    }
    if (cursor < p.text.length) {
      nodes.push(...renderTextSegment(p.text.slice(cursor), cursor, 'txt-end'));
    }

    return (
      <>
        <span>{nodes}</span>
        {appendMarks.map((m) => (
          <span key={m.id} className="ml-1">
            {renderMarkChip(m)}
          </span>
        ))}
        {afterMarks.length > 0 && (
          <div className="mt-1.5 pl-3 border-l-2 border-[#0F4C81]/40 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-sans text-slate-500">Dòng chèn bên dưới:</span>
            {afterMarks.map((m) => renderMarkChip(m))}
          </div>
        )}
      </>
    );
  };

  // ==================== BƯỚC 3 & 4: CẤU HÌNH FORM, THỬ NHẬP & LƯU ====================
  const handleUpdateField = (idx: number, patch: Partial<EditableField>) => {
    setFields((prev) => prev.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  };

  const handleMoveField = (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= fields.length) return;
    setFields((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, item);
      return copy;
    });
  };

  const handleRemoveField = (idx: number) => {
    setFields((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleFillSampleTestData = () => {
    const filled: Record<string, string> = {};
    for (const f of fields) {
      const k = f.name || f.id;
      if (f.type === 'date') filled[k] = new Date().toISOString().slice(0, 10);
      else if (f.type === 'email') filled[k] = 'giangvien@ctump.edu.vn';
      else if (f.type === 'tel') filled[k] = '0912.345.678';
      else if (f.type === 'number') filled[k] = '15.000.000 đồng';
      else if (k === 'ho_ten') filled[k] = 'TS. Nguyễn Văn A';
      else if (k === 'department' || k === 'don_vi_uppercase' || k === 'ten_don_vi') {
        filled[k] = 'Khoa Công nghệ Thông tin';
      } else if (k === 'so_hieu') filled[k] = '05';
      else filled[k] = `Nội dung thử nghiệm cho "${f.label}"`;
    }
    setTestFormData(filled);
    showToast('Đã điền nhanh dữ liệu mẫu để kiểm tra!');
  };

  const handleGoToTestStep = () => {
    if (!title.trim()) {
      const msg = 'Vui lòng nhập Tên biểu mẫu trước khi tiếp tục.';
      setErrorMsg(msg);
      showToast(msg, 'error');
      return;
    }
    if (fields.length === 0) {
      const msg = 'Biểu mẫu cần có ít nhất 1 mục nhập liệu.';
      setErrorMsg(msg);
      showToast(msg, 'error');
      return;
    }
    setErrorMsg(null);
    setTestFormData((prev) => {
      const next = { ...prev };
      for (const f of fields) {
        const k = f.name || f.id;
        if (next[k] === undefined) {
          next[k] = f.type === 'date' ? new Date().toISOString().slice(0, 10) : '';
        }
      }
      return next;
    });
    setStep(4);
  };

  const handleDownloadPreviewDocx = async () => {
    if (activeFiles.length === 0) {
      showToast('Cần tải lên tệp Word để kết xuất bản xem thử.', 'error');
      return;
    }
    setIsPreviewingDocx(true);
    setErrorMsg(null);
    try {
      for (let i = 0; i < activeFiles.length; i += 1) {
        const blob = await previewDynamicTemplateDocx(activeFiles[i], [], testFormData);
        const safeLabel = (fileLabels[i] || code.trim() || `Tep_${i + 1}`).replace(
          /[^a-zA-Z0-9._-]+/g,
          '_'
        );
        saveAs(blob, `Xem_thu_${safeLabel}.docx`);
        if (i < activeFiles.length - 1) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }
      setHasTestedWord(true);
      showToast(
        activeFiles.length > 1
          ? `Đã tải đủ ${activeFiles.length} tệp Word điền thử! Nếu ổn hãy bấm Lưu.`
          : 'Đã tải tệp Word điền thử! Mở kiểm tra ổn hãy bấm Lưu.'
      );
    } catch (err: any) {
      const msg = err?.message || 'Không thể tạo tệp Word xem thử.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setIsPreviewingDocx(false);
    }
  };

  const handleSave = async (useImmediately = false) => {
    if (!title.trim()) {
      const msg = 'Vui lòng nhập Tên biểu mẫu.';
      setErrorMsg(msg);
      showToast(msg, 'error');
      return;
    }
    if (activeFiles.length === 0 && !existingFileName) {
      const msg = 'Vui lòng tải lên ít nhất 1 tệp Word.';
      setErrorMsg(msg);
      showToast(msg, 'error');
      return;
    }
    if (fields.length === 0) {
      const msg = 'Biểu mẫu chưa có mục thông tin nào để tạo Form.';
      setErrorMsg(msg);
      showToast(msg, 'error');
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);
    try {
      const saved = await uploadDynamicTemplate({
        id: editingTemplate?.id,
        code: code.trim() || `BM-${Date.now().toString().slice(-4)}`,
        title: title.trim(),
        category: category.trim() || 'Biểu mẫu tùy chỉnh',
        description: description.trim(),
        fields: fields.map((f, idx) => ({
          id: f.id || `f-dyn-${f.name}`,
          name: f.name,
          label: f.label.trim() || f.name,
          type: f.type || 'text',
          required: Boolean(f.required),
          placeholder: f.placeholder || `Nhập ${f.label.toLowerCase()}...`,
          wordPlaceholder: f.wordPlaceholder || `{${f.name}}`,
          section: f.section || 'Thông tin biểu mẫu',
          order: idx + 1,
        })),
        files: activeFiles.length > 0 ? activeFiles : undefined,
        fileLabels: fileLabels.length > 0 ? fileLabels : undefined,
        fileName: existingFileName || undefined,
      });
      showToast(`Đã lưu biểu mẫu "${saved.title}" thành công!`);
      await onSaved(saved);
      onClose();
      if (useImmediately && onSavedAndUse) {
        onSavedAndUse(saved);
      }
    } catch (err: any) {
      const msg = err?.message || 'Không thể lưu biểu mẫu.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3">
      <div className="bg-white rounded-lg border border-slate-300 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-[#0F4C81] text-white shrink-0">
          <div className="flex items-center gap-3">
            <FileText className="w-5 h-5" />
            <div>
              <h2 className="text-base font-bold">
                {editingTemplate
                  ? 'Cấu hình biểu mẫu tùy chỉnh'
                  : 'Thêm biểu mẫu & Tạo hồ sơ từ tệp Word'}
              </h2>
              <p className="text-xs text-blue-100">
                Hỗ trợ cả tệp Word bình thường chưa có biến (hệ thống hỗ trợ gắn & kiểm tra biến) lẫn tệp Word đã có sẵn {'{ten_bien}'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-white/15 transition-colors cursor-pointer"
            title="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stepper 4 bước rõ ràng */}
        <div className="px-5 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0 text-xs">
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { num: 1 as WizardStep, label: '1. Chọn tệp Word' },
              { num: 2 as WizardStep, label: '2. Thêm & Kiểm tra biến Word' },
              { num: 3 as WizardStep, label: '3. Cấu hình biểu mẫu & Lưu' },
              { num: 4 as WizardStep, label: '4. Thử điền dữ liệu (Tùy chọn)' },
            ].map((item, i) => {
              const active = step === item.num;
              const done = step > item.num;
              return (
                <React.Fragment key={item.num}>
                  <button
                    type="button"
                    onClick={() => {
                      if (item.num === 1) setStep(1);
                      else if (item.num === 2 && taggingDrafts.length > 0) setStep(2);
                      else if (item.num === 3 && (fields.length > 0 || editingTemplate)) setStep(3);
                      else if (item.num === 4 && fields.length > 0 && activeFiles.length > 0) {
                        handleGoToTestStep();
                      }
                    }}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${active
                        ? 'bg-[#0F4C81] text-white'
                        : done
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          : 'bg-white text-slate-500 border border-slate-200'
                      }`}
                  >
                    {done && <Check className="w-3.5 h-3.5" />}
                    <span>{item.label}</span>
                  </button>
                  {i < 3 && <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />}
                </React.Fragment>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowDict((v) => !v)}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${showDict
                ? 'bg-[#0F4C81] text-white border-[#0F4C81]'
                : 'bg-white text-[#0F4C81] border-blue-300 hover:bg-blue-50'
              }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Kho biến chuẩn ({QUICK_FILL_PRESETS.length})
          </button>
        </div>

        {/* Error banner */}
        {errorMsg && (
          <div className="mx-5 mt-3 flex items-start gap-2 p-2.5 rounded-md bg-rose-50 border border-rose-300 text-rose-800 text-xs shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Drawer Từ điển biến chuẩn */}
        {showDict && (
          <div className="mx-5 mt-3 p-3.5 rounded-lg bg-blue-50/70 border border-blue-200 space-y-2 shrink-0 max-h-44 overflow-y-auto">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#0F4C81]">
                Bấm vào biến bên dưới để sao chép (các biến chuẩn này sẽ tự động điền từ Hồ sơ cá nhân & kế thừa từ hồ sơ cũ):
              </span>
              <button
                type="button"
                onClick={() => setShowDict(false)}
                className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Ẩn
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_FILL_PRESETS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => handleCopyTag(p.key)}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-white border border-blue-200 hover:border-[#0F4C81] text-[11px] text-slate-800 transition-colors cursor-pointer"
                  title={p.label}
                >
                  <span className="font-mono font-bold text-[#0F4C81]">{`{${p.key}}`}</span>
                  <span className="text-slate-500">— {p.label}</span>
                  {copiedKey === p.key ? (
                    <Check className="w-3 h-3 text-emerald-600" />
                  ) : (
                    <Copy className="w-3 h-3 text-slate-400" />
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ==================== BƯỚC 1: CHỌN FILE WORD (CÓ BIẾN SẴN HOẶC CHƯA CÓ BIẾN) ==================== */}
        {step === 1 && (
          <div className="p-6 overflow-y-auto flex-1 bg-slate-50/40 flex items-center justify-center">
            <div className="w-full max-w-2xl bg-white rounded-lg border border-slate-200 p-6 space-y-5 shadow-xs">
              <div className="text-center space-y-1.5">
                <h3 className="text-base font-bold text-slate-900">
                  Tải tệp Word lên (Chưa có biến hoặc đã có biến đều được)
                </h3>
                <p className="text-sm text-slate-500 leading-relaxed">
                  • Nếu tải <strong>tệp Word bình thường chưa có biến</strong>: Hệ thống tự gợi ý biến vào các chỗ trống, cho phép bạn thêm/sửa và tải tệp Word đã chèn biến về kiểm tra trước khi tiếp tục.<br />
                  • Có thể chọn <strong>nhiều tệp đi chung (Tệp A, Tệp B...)</strong> để gộp chung 1 biểu mẫu nhập liệu.
                </p>
              </div>

              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".docx,.doc,.docm,.dotx,.dot,.rtf,.odt,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/rtf,application/vnd.oasis.opendocument.text"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-300 hover:border-[#0F4C81] rounded-lg bg-slate-50 hover:bg-blue-50/40 p-7 text-center cursor-pointer transition-colors"
                >
                  <div className="flex flex-col items-center gap-1.5 text-slate-600">
                    <Upload className="w-8 h-8 text-[#0F4C81]" />
                    <span className="text-sm font-bold text-slate-800">
                      {rawFiles.length === 0
                        ? 'Bấm vào đây để chọn tệp Word bình thường hoặc tệp đã có biến'
                        : 'Bấm để thêm tệp Word đi kèm (Tệp B, Tệp C...)'}
                    </span>
                    <span className="text-xs text-slate-500">
                      Hỗ trợ: .docx, .doc, .docm, .dotx, .dot, .rtf, .odt (tối đa 10 tệp đi chung)
                    </span>
                  </div>
                </div>
              </div>

              {rawFiles.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-800 inline-flex items-center gap-1.5">
                      <Files className="w-4 h-4 text-[#0F4C81]" />
                      Danh sách tệp đã chọn ({rawFiles.length} tệp):
                    </span>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 text-[#0F4C81] font-semibold hover:underline cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Thêm tệp đi kèm
                    </button>
                  </div>

                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-md overflow-hidden">
                    {rawFiles.map((f, idx) => (
                      <div key={`${f.name}-${idx}`} className="flex items-center gap-2.5 px-3 py-2 bg-slate-50/50">
                        <span className="text-xs font-bold text-[#0F4C81] w-14 shrink-0">
                          Tệp {idx + 1}:
                        </span>
                        <input
                          type="text"
                          value={fileLabels[idx] || ''}
                          onChange={(e) =>
                            setFileLabels((prev) =>
                              prev.map((lb, i) => (i === idx ? e.target.value : lb))
                            )
                          }
                          placeholder="Tên hiển thị tệp (VD: Tờ trình 3a)"
                          className="flex-1 px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0F4C81]"
                        />
                        <span className="text-[11px] text-slate-500 shrink-0 hidden sm:inline">
                          {(f.size / 1024).toFixed(1)} KB
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemovePickedFile(idx)}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Xóa tệp này"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isExtracting}
                      onClick={() => handleAnalyzeUploadedFiles(true)}
                      className="px-4 py-2 rounded-md bg-blue-50 text-[#0F4C81] border border-blue-200 hover:bg-blue-100 text-xs font-bold disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Tự động gắn biến & Kiểm tra trên Word</span>
                    </button>

                    <button
                      type="button"
                      disabled={isExtracting}
                      onClick={() => handleAnalyzeUploadedFiles(false)}
                      className="px-5 py-2 rounded-md bg-[#0F4C81] text-white text-xs font-bold hover:bg-[#0B3A63] disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
                    >
                      {isExtracting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ArrowRight className="w-4 h-4" />
                      )}
                      <span>
                        {isExtracting ? 'Đang phân tích tệp Word...' : 'Tiếp tục'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>Tham khảo tệp Word mẫu chuẩn:</span>
                <div className="flex flex-wrap gap-1.5">
                  {BUILTIN_SAMPLE_LIST.map((item) => (
                    <a
                      key={item.id}
                      href={`${API_BASE_URL}/templates/${encodeURIComponent(item.id)}/file`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 border border-slate-300 text-[11px] font-medium text-slate-700 hover:bg-blue-50 hover:text-[#0F4C81]"
                    >
                      <Download className="w-3 h-3" />
                      {item.label}
                    </a>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ==================== BƯỚC 2: THÊM BIẾN & KIỂM TRA FILE WORD ĐÃ CHÈN BIẾN ==================== */}
        {step === 2 && activeDraft && (
          <div className="p-5 overflow-y-auto flex-1 bg-slate-50/50 space-y-4">
            {/* Banner hướng dẫn + Nút tải file Word đã chèn biến để kiểm tra */}
            <div className="bg-blue-50/90 border border-blue-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1 max-w-2xl">
                <div className="flex items-center gap-2 text-sm font-bold text-[#0F4C81]">
                  <Sparkles className="w-4 h-4 shrink-0" />
                  <span>
                    Thêm biến vào tệp Word &amp; Tải tệp Word đã chèn biến về kiểm tra
                  </span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  1. Hệ thống đã gợi ý sẵn các thẻ <code className="font-mono font-bold text-[#0F4C81]">{'{ten_bien}'}</code> ở những chỗ bỏ trống. Bạn có thể <strong>bôi đen đoạn chữ hoặc khoảng trắng bất kỳ</strong> trên dòng văn bản hoặc bấm <strong>"+ Cuối dòng / + Dòng dưới"</strong> để gắn thêm biến.<br />
                  2. Bấm <strong>"Tải tệp Word đã chèn biến (.docx)"</strong> để mở Microsoft Word kiểm tra vị trí, rồi bấm <strong>"Đã chèn biến đúng → Tiếp tục"</strong>.
                </p>
              </div>

              <button
                type="button"
                disabled={isDownloadingTagged}
                onClick={handleDownloadTaggedWordForCheck}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-bold bg-white text-[#0F4C81] border border-[#0F4C81] hover:bg-blue-100 disabled:opacity-50 cursor-pointer shadow-2xs shrink-0"
              >
                {isDownloadingTagged ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>
                  {taggingDrafts.length > 1
                    ? `Tải ${taggingDrafts.length} tệp Word đã chèn biến (.docx)`
                    : 'Tải tệp Word đã chèn biến (.docx) để kiểm tra'}
                </span>
              </button>
            </div>

            {hasDownloadedTaggedCheck && (
              <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <FileCheck2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  Đã tải tệp Word có gắn {'{ten_bien}'} về máy! Hãy mở kiểm tra — nếu đã đúng vị trí, bấm "Đã chèn biến đúng → Tiếp tục" ở góc dưới bên phải.
                </span>
              </div>
            )}

            {/* Tabs chuyển file nếu tải bộ nhiều file A, B */}
            {taggingDrafts.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto bg-white p-1.5 rounded-lg border border-slate-200">
                {taggingDrafts.map((d, idx) => {
                  const count = d.existingVars.length + d.marks.length;
                  return (
                    <button
                      key={`${d.originalFile.name}-${idx}`}
                      type="button"
                      onClick={() => {
                        setActiveDraftIdx(idx);
                        setPendingInsert(null);
                        setEditingMarkId(null);
                      }}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${activeDraftIdx === idx
                          ? 'bg-[#0F4C81] text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                        }`}
                    >
                      Tệp {idx + 1}: {fileLabels[idx] || d.label} ({count} biến)
                    </button>
                  );
                })}
              </div>
            )}

            {/* Tóm tắt nhanh các biến hiện có trên tệp đang xem */}
            <div className="bg-white rounded-lg border border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bold text-slate-800">
                  Biến trong tệp này ({activeDraft.existingVars.length + activeDraft.marks.length}):
                </span>
                {activeDraft.existingVars.map((v) => (
                  <span
                    key={`ex-${v}`}
                    className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-[11px] font-semibold"
                    title="Biến đã có sẵn trong file gốc"
                  >
                    {`{${v}}`}
                  </span>
                ))}
                {activeDraft.marks.map((m) => (
                  <span
                    key={`mk-${m.id}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-[#0F4C81] font-mono text-[11px] font-semibold"
                  >
                    <span>{`{${m.variableKey}}`}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveMark(m.id)}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                      title="Xóa biến này"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {activeDraft.existingVars.length === 0 && activeDraft.marks.length === 0 && (
                  <span className="text-slate-400 italic">
                    Chưa có biến nào — quét chọn đoạn chữ hoặc bấm "+ Chèn biến" bên dưới
                  </span>
                )}
              </div>
            </div>

            {/* Hộp đổi tên biến nhanh khi bấm vào 1 chip {ten_bien} */}
            {editingMarkId && (() => {
              const targetMark = activeDraft.marks.find((m) => m.id === editingMarkId);
              if (!targetMark) return null;
              return (
                <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-amber-950">
                      Đổi biến cho vị trí "{targetMark.originalText ? (!targetMark.originalText.trim() ? 'khoảng trắng' : targetMark.originalText) : 'chèn thêm'}":
                    </span>
                    <select
                      value={
                        QUICK_FILL_PRESETS.some((p) => p.key === targetMark.variableKey)
                          ? targetMark.variableKey
                          : ''
                      }
                      onChange={(e) => {
                        if (e.target.value) {
                          handleUpdateMarkVariable(targetMark.id, e.target.value);
                        }
                      }}
                      className="px-2.5 py-1 bg-white border border-amber-300 rounded text-xs font-medium text-slate-800"
                    >
                      <option value="">-- Chọn từ Kho biến chuẩn --</option>
                      {QUICK_FILL_PRESETS.map((p) => (
                        <option key={p.key} value={p.key}>
                          {`{${p.key}}`} — {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingMarkId(null)}
                    className="px-2.5 py-1 bg-white border border-slate-300 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    Đóng
                  </button>
                </div>
              );
            })()}

            {/* Trang giấy hiển thị nội dung Word & gắn biến trực tiếp */}
            <div className="bg-white rounded-lg border border-slate-300 shadow-xs p-5 sm:p-7 max-w-4xl mx-auto space-y-1.5">
              {activeDraft.paragraphs.map((p) => {
                const marksOnPara = activeDraft.marks.filter((m) => m.paragraphIndex === p.index);
                const isPendingHere = pendingInsert?.paragraphIndex === p.index;

                return (
                  <div key={p.index} className="group">
                    <div
                      data-para-idx={p.index}
                      onMouseUp={() => handleParagraphMouseUp(p)}
                      className={`relative py-1.5 px-2.5 rounded-md transition-colors flex items-start justify-between gap-3 ${marksOnPara.length > 0
                          ? 'bg-blue-50/40 border border-blue-100'
                          : 'hover:bg-slate-50 border border-transparent'
                        }`}
                    >
                      <div
                        style={{ fontFamily: '"Times New Roman", Times, serif' }}
                        className={`flex-1 text-[15px] leading-relaxed text-slate-900 select-text whitespace-pre-wrap ${p.align === 'center' ? 'text-center' : p.align === 'right' ? 'text-right' : 'text-left'
                          } ${p.bold ? 'font-bold' : ''}`}
                      >
                        {renderParagraphWithInlineMarks(p, marksOnPara)}
                      </div>

                      <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-1 shrink-0 pt-0.5">
                        <button
                          type="button"
                          onClick={() => handleStartLineInsert(p, 'append')}
                          className="px-2 py-0.5 rounded bg-white hover:bg-blue-50 text-[11px] font-semibold text-[#0F4C81] border border-slate-200 hover:border-[#0F4C81] cursor-pointer"
                          title="Chèn thêm biến vào cuối dòng này"
                        >
                          + Cuối dòng
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStartLineInsert(p, 'after')}
                          className="px-2 py-0.5 rounded bg-white hover:bg-blue-50 text-[11px] font-semibold text-slate-600 hover:text-[#0F4C81] border border-slate-200 cursor-pointer"
                          title="Chèn thêm 1 dòng biến ngay bên dưới mục này"
                        >
                          + Dòng dưới
                        </button>
                      </div>
                    </div>

                    {/* Khung chọn biến hiện ngay dưới dòng vừa bôi đen hoặc bấm + Chèn biến */}
                    {isPendingHere && pendingInsert && (
                      <div className="my-2 ml-2 p-3.5 rounded-lg bg-blue-50 border border-[#0F4C81]/30 space-y-2.5 text-xs shadow-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#0F4C81]">
                            {pendingInsert.mode === 'replace'
                              ? !pendingInsert.selectedText.trim()
                                ? `Chèn biến vào khoảng trắng đã chọn (${pendingInsert.selectedText.length} dấu cách):`
                                : `Thay đoạn "${pendingInsert.selectedText}" bằng biến:`
                              : pendingInsert.mode === 'append'
                                ? 'Chèn biến vào cuối dòng này:'
                                : 'Chèn biến thành dòng mới ngay bên dưới:'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setPendingInsert(null)}
                            className="text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            Hủy
                          </button>
                        </div>

                        {/* Chọn nhanh 1 chạm từ Kho biến chuẩn */}
                        <div className="space-y-1">
                          <span className="text-[11px] font-semibold text-slate-600 block">
                            Cách 1 — Bấm chọn nhanh biến chuẩn có sẵn:
                          </span>
                          <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
                            {QUICK_FILL_PRESETS.map((preset) => (
                              <button
                                key={preset.key}
                                type="button"
                                onClick={() => handleCommitInsertMark(preset.key, preset.label)}
                                className="px-2 py-1 rounded bg-white hover:bg-[#0F4C81] text-slate-800 hover:text-white border border-blue-200 text-[11px] font-medium transition-colors cursor-pointer"
                              >
                                <span className="font-mono font-bold">{`{${preset.key}}`}</span> — {preset.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Hoặc đặt tên mục thông tin mới */}
                        <div className="pt-2 border-t border-blue-200/70 flex flex-col sm:flex-row items-stretch sm:items-end gap-2">
                          <div className="flex-1">
                            <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                              Cách 2 — Đặt tên mục thông tin mới:
                            </label>
                            <input
                              type="text"
                              value={customVarLabel}
                              onChange={(e) => {
                                const lb = e.target.value;
                                setCustomVarLabel(lb);
                                setCustomVarKey(
                                  vietnameseLabelToVariableKey(lb, getAllUsedKeysInDrafts())
                                );
                              }}
                              placeholder="VD: Số hợp đồng chuyển giao"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs focus:outline-none focus:border-[#0F4C81]"
                            />
                          </div>
                          <div className="sm:w-48">
                            <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                              Mã biến trong Word:
                            </label>
                            <input
                              type="text"
                              value={customVarKey}
                              onChange={(e) => setCustomVarKey(e.target.value)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs text-[#0F4C81] font-bold focus:outline-none focus:border-[#0F4C81]"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCommitInsertMark(customVarKey, customVarLabel)}
                            className="px-4 py-1.5 rounded bg-[#0F4C81] hover:bg-[#0B3A63] text-white font-bold text-xs cursor-pointer shrink-0"
                          >
                            Chèn biến này
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ==================== BƯỚC 3: CẤU HÌNH FORM & LƯU NHƯ BÌNH THƯỜNG ==================== */}
        {step === 3 && (
          <div className="p-6 overflow-y-auto flex-1 bg-slate-50/40 space-y-4">
            {/* Thông tin biểu mẫu */}
            <div className="bg-white rounded-lg border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-[#0F4C81]">
                  Thông tin biểu mẫu
                </span>
                <div className="flex items-center gap-2 flex-wrap">
                  {editingTemplate && activeFiles.length === 0 && (
                    <a
                      href={`${API_BASE_URL}/templates/${encodeURIComponent(editingTemplate.id)}/file`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-50 border border-blue-200 text-xs font-semibold text-[#0F4C81] hover:bg-blue-100"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Tải tệp Word đang dùng
                    </a>
                  )}
                  {activeFiles.length > 0 && (
                    <span className="text-xs text-emerald-700 font-semibold inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {activeFiles.length > 1
                        ? `Bộ ${activeFiles.length} tệp đi chung (${rawVariables.length} biến đã gộp)`
                        : `Tệp: ${activeFiles[0].name} (${rawVariables.length} biến đã sẵn sàng)`}
                    </span>
                  )}
                </div>
              </div>

              {filesSummary.length > 1 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {filesSummary.map((fs, i) => (
                    <span
                      key={`${fs.originalName}-${i}`}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-50 border border-slate-200 text-[11px] text-slate-700"
                    >
                      <strong className="text-[#0F4C81]">Tệp {i + 1}:</strong>{' '}
                      {fileLabels[i] || fs.label || fs.originalName} ({fs.variables.length} biến)
                    </span>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mã biểu mẫu
                  </label>
                  <input
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="VD: Mẫu 3a-CGCN"
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#0F4C81]"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tên biểu mẫu <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="VD: Biên bản chuyển giao công nghệ"
                    className="w-full px-3 py-1.5 text-sm font-semibold border border-slate-300 rounded-md focus:outline-none focus:border-[#0F4C81]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mô tả ngắn
                  </label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Áp dụng cho..."
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#0F4C81]"
                  />
                </div>
              </div>
            </div>

            {/* Bảng danh sách mục nhập liệu */}
            <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs flex-wrap gap-2">
                <span className="font-bold text-slate-800">
                  Danh sách mục thông tin trên biểu mẫu nhập liệu ({fields.length} mục)
                </span>
                <span className="text-slate-500">
                  Dùng ↑ / ↓ để sắp xếp thứ tự hiển thị cho giảng viên
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100/70 border-b border-slate-200 text-slate-700">
                      <th className="py-2 px-3 w-16 text-center">Thứ tự</th>
                      <th className="py-2 px-3 w-48">Biến trong Word</th>
                      <th className="py-2 px-3">Tên mục hiển thị trên Form</th>
                      <th className="py-2 px-3 w-48">Kiểu nhập liệu</th>
                      <th className="py-2 px-3 w-20 text-center">Bắt buộc</th>
                      <th className="py-2 px-3 w-12 text-center">Xóa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {fields.map((f, idx) => (
                      <tr key={f.id || f.name} className="hover:bg-slate-50">
                        <td className="py-2 px-2 text-center">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveField(idx, -1)}
                              className="p-0.5 text-slate-400 hover:text-[#0F4C81] disabled:opacity-30 cursor-pointer"
                              title="Lên"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === fields.length - 1}
                              onClick={() => handleMoveField(idx, 1)}
                              className="p-0.5 text-slate-400 hover:text-[#0F4C81] disabled:opacity-30 cursor-pointer"
                              title="Xuống"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-mono font-bold text-[#0F4C81]">
                            {f.wordPlaceholder || `{${f.name}}`}
                          </div>
                          <span
                            className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold ${f.isNewVar
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                              }`}
                          >
                            {f.isNewVar ? 'Biến tùy chỉnh' : 'Biến chuẩn (tự điền)'}
                          </span>
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="text"
                            value={f.label}
                            onChange={(e) => handleUpdateField(idx, { label: e.target.value })}
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs font-medium text-slate-900 focus:outline-none focus:border-[#0F4C81]"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <select
                            value={f.type}
                            onChange={(e) =>
                              handleUpdateField(idx, {
                                type: e.target.value as TemplateField['type'],
                              })
                            }
                            className="w-full px-2 py-1.5 border border-slate-300 rounded text-xs bg-white focus:outline-none focus:border-[#0F4C81]"
                          >
                            {FIELD_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(f.required)}
                            onChange={(e) =>
                              handleUpdateField(idx, { required: e.target.checked })
                            }
                            className="w-4 h-4 accent-[#0F4C81]"
                          />
                        </td>
                        <td className="py-2 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveField(idx)}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="Xóa mục này"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ==================== BƯỚC 4: THỬ NHẬP FORM & TẢI FILE WORD KẾT QUẢ ==================== */}
        {step === 4 && (
          <div className="p-6 overflow-y-auto flex-1 bg-slate-50/40">
            <div className="max-w-4xl mx-auto space-y-4">
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <FlaskConical className="w-5 h-5 text-[#0F4C81] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-bold text-[#0F4C81]">
                      Thử điền dữ liệu &amp; Tải thử tệp Word kết quả (Tùy chọn)
                    </p>
                    <p className="text-xs text-slate-700 mt-0.5">
                      Điền thử dữ liệu rồi bấm <strong>"Tải thử tệp Word"</strong> để xem văn bản hoàn chỉnh sau khi ghép dữ liệu (Times New Roman 13pt, lề Nghị định 30).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleFillSampleTestData}
                  className="px-3 py-1.5 rounded-md text-xs font-semibold bg-white border border-blue-300 text-[#0F4C81] hover:bg-blue-100 shrink-0 cursor-pointer"
                >
                  Điền nhanh dữ liệu mẫu
                </button>
              </div>

              <div className="bg-white rounded-lg border border-slate-200 p-5 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {fields.map((f) => {
                    const key = f.name || f.id;
                    const val = testFormData[key] ?? '';
                    return (
                      <div key={key} className={f.type === 'textarea' ? 'md:col-span-2' : ''}>
                        <label className="block text-xs font-semibold text-slate-800 mb-1">
                          {f.label} {f.required && <span className="text-rose-500">*</span>}
                        </label>
                        {f.type === 'textarea' ? (
                          <textarea
                            rows={2}
                            value={val}
                            onChange={(e) =>
                              setTestFormData((prev) => ({ ...prev, [key]: e.target.value }))
                            }
                            placeholder={f.placeholder || `Nhập thử ${f.label.toLowerCase()}...`}
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#0F4C81]"
                          />
                        ) : (
                          <input
                            type={f.type === 'date' ? 'date' : 'text'}
                            value={val}
                            onChange={(e) =>
                              setTestFormData((prev) => ({ ...prev, [key]: e.target.value }))
                            }
                            placeholder={f.placeholder || `Nhập thử ${f.label.toLowerCase()}...`}
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#0F4C81]"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-600">
                    {hasTestedWord ? (
                      <span className="text-emerald-700 font-semibold inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        Đã tải tệp Word điền thử! Nếu đúng ý, bấm Lưu ở góc dưới bên phải.
                      </span>
                    ) : (
                      <span>Bấm nút bên phải để tải tệp Word (.docx) đã điền dữ liệu thử về máy.</span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={isPreviewingDocx || activeFiles.length === 0}
                    onClick={handleDownloadPreviewDocx}
                    className="px-4 py-2 rounded-md text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
                  >
                    {isPreviewingDocx ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    {activeFiles.length > 1
                      ? `Tải thử cả ${activeFiles.length} tệp Word (.docx)`
                      : 'Tải thử tệp Word (.docx)'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between px-5 py-3 border-t border-slate-200 bg-white shrink-0 gap-2 flex-wrap">
          <div>
            {step === 1 && (
              <p className="text-xs text-slate-500">
                Chọn tệp Word bình thường hoặc tệp đã có {'{ten_bien}'} để bắt đầu.
              </p>
            )}
            {step === 2 && (
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-3.5 py-2 rounded-md text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Chọn lại tệp Word
              </button>
            )}
            {step === 3 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(taggingDrafts.length > 0 ? 2 : 1)}
                  className="px-3.5 py-2 rounded-md text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {taggingDrafts.length > 0 ? 'Quay lại kiểm tra biến Word' : 'Chọn tệp Word khác'}
                </button>
              </div>
            )}
            {step === 4 && (
              <button
                type="button"
                onClick={() => setStep(3)}
                className="px-3.5 py-2 rounded-md text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Quay lại sửa cấu hình
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-md text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 cursor-pointer"
            >
              Hủy
            </button>

            {step === 2 && (
              <>
                <button
                  type="button"
                  disabled={isDownloadingTagged}
                  onClick={handleDownloadTaggedWordForCheck}
                  className="px-3.5 py-2 rounded-md text-xs font-semibold text-[#0F4C81] bg-blue-50 border border-blue-200 hover:bg-blue-100 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Kiểm tra tệp Word đã chèn biến</span>
                </button>

                <button
                  type="button"
                  disabled={isConfirmingTags}
                  onClick={handleConfirmTaggedFilesAndContinue}
                  className="px-4 py-2 rounded-md text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isConfirmingTags ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>
                    {isConfirmingTags ? 'Đang đóng gói biến...' : 'Đã chèn biến đúng → Tiếp tục'}
                  </span>
                </button>
              </>
            )}

            {step === 3 && (
              <>
                {activeFiles.length > 0 && (
                  <button
                    type="button"
                    disabled={fields.length === 0}
                    onClick={handleGoToTestStep}
                    className="px-3.5 py-2 rounded-md text-xs font-semibold text-[#0F4C81] bg-blue-50 border border-blue-200 hover:bg-blue-100 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FlaskConical className="w-3.5 h-3.5" />
                    <span>Thử điền & Tải Word</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleSave(false)}
                  className="px-4 py-2 rounded-md text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingTemplate ? 'Lưu thay đổi' : 'Lưu biểu mẫu'}</span>
                </button>

                {!editingTemplate && onSavedAndUse && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleSave(true)}
                    className="px-4 py-2 rounded-md text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Lưu & Tạo hồ sơ ngay</span>
                  </button>
                )}
              </>
            )}

            {step === 4 && (
              <>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleSave(false)}
                  className="px-4 py-2 rounded-md text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingTemplate ? 'Xác nhận lưu thay đổi' : 'Lưu biểu mẫu'}</span>
                </button>

                {!editingTemplate && onSavedAndUse && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleSave(true)}
                    className="px-4 py-2 rounded-md text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Lưu & Tạo hồ sơ ngay</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
