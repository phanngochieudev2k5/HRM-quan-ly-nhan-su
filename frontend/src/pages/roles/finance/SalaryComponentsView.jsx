import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  DollarSign, Calculator, Plus, CheckCircle2, Lock, Unlock,
  RefreshCw, Search, Users, Shield, Edit3, AlertCircle,
  TrendingUp, Wallet, Calendar, Sparkles, X, Filter, AlertTriangle, Trash2
} from 'lucide-react';
import StatCard from '../../../components/common/StatCard';
import EmptyState from '../../../components/common/EmptyState';
import ConfirmModal from '../../../components/common/ConfirmModal';
import PayrollService from '../../../services/PayrollService';
import '../../../styles/roles/finance/SalaryComponentsView.css';

const TAX_2026 = {
  PERSONAL_DEDUCTION: 15500000,
  DEPENDENT_DEDUCTION: 6200000,
  BASE_INS_CAP: 20 * 2530000,
  UNEMP_INS_CAP: 20 * 5310000,
  BHXH_RATE: 0.08,
  BHYT_RATE: 0.015,
  BHTN_RATE: 0.01,
  BRACKETS: [
    { limit: 10000000, rate: 0.05 },
    { limit: 30000000, rate: 0.10 },
    { limit: 60000000, rate: 0.20 },
    { limit: 100000000, rate: 0.30 },
    { limit: Infinity, rate: 0.35 }
  ]
};

const calculateTax2026 = (taxableIncome) => {
  const income = Math.max(0, Number(taxableIncome) || 0);
  if (income <= 0) return 0;
  let tax = 0;
  let prev = 0;
  for (const b of TAX_2026.BRACKETS) {
    if (income <= prev) break;
    tax += (Math.min(income, b.limit) - prev) * b.rate;
    prev = b.limit;
  }
  return Math.round(tax);
};

const formatMoney = (n) => Math.round(+n || 0).toLocaleString('vi-VN');
const formatVND = (n) => `${formatMoney(n)} đ`;

const parsePeriodYearMonth = (periodCode = '', periodName = '') => {
  const codeStr = String(periodCode || '').trim();
  const nameStr = String(periodName || '').trim();

  let match = codeStr.match(/(\d{4})[-_](\d{1,2})/);
  if (match) {
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return { year, month };
    }
  }

  match = codeStr.match(/\b(20\d{2})[/]?(0?[1-9]|1[0-2])\b/);
  if (match) {
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return { year, month };
    }
  }

  match = nameStr.match(/th[áa]ng\s*(\d{1,2})\s*[\/\-]\s*(\d{4})/i);
  if (match) {
    const month = parseInt(match[1], 10);
    const year = parseInt(match[2], 10);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return { year, month };
    }
  }

  match = nameStr.match(/\b(0?[1-9]|1[0-2])\s*[\/\-]\s*(20\d{2})\b/);
  if (match) {
    const month = parseInt(match[1], 10);
    const year = parseInt(match[2], 10);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return { year, month };
    }
  }

  return null;
};

const calcStandardWorkDaysInMonth = (year, month) => {
  const y = Number(year);
  const m = Number(month);
  if (!y || Number.isNaN(y) || !m || Number.isNaN(m) || m < 1 || m > 12) return 26;
  const daysInMonth = new Date(y, m, 0).getDate();
  let workDays = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    if (new Date(y, m - 1, d).getDay() !== 0) {
      workDays += 1;
    }
  }
  return workDays;
};

const suggestNextPeriodFromList = (periodsList = []) => {
  let maxScore = -1;
  let latest = null;
  for (const p of periodsList || []) {
    const parsed = parsePeriodYearMonth(p?.PeriodCode, p?.PeriodName);
    if (!parsed) continue;
    const score = parsed.year * 12 + parsed.month;
    if (score > maxScore) {
      maxScore = score;
      latest = parsed;
    }
  }

  let year;
  let month;
  if (latest) {
    year = latest.month === 12 ? latest.year + 1 : latest.year;
    month = latest.month === 12 ? 1 : latest.month + 1;
  } else {
    const now = new Date();
    year = now.getFullYear();
    month = now.getMonth() + 1;
  }

  const mm = String(month).padStart(2, '0');
  return {
    year,
    month,
    monthInput: `${year}-${mm}`,
    periodCode: `PR-${year}-${mm}`,
    periodName: `Kỳ lương tháng ${mm}/${year}`,
    standardWorkDays: calcStandardWorkDaysInMonth(year, month)
  };
};

const formatDateVn = (isoDate) => {
  if (!isoDate) return '';
  const parts = String(isoDate).slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const getPeriodDisplayRange = (period) => {
  if (!period) return null;
  if (period.StartDate && period.EndDate) {
    return `${formatDateVn(period.StartDate)} – ${formatDateVn(period.EndDate)}`;
  }
  const parsed = parsePeriodYearMonth(period.PeriodCode, period.PeriodName);
  if (!parsed) return null;
  const mm = String(parsed.month).padStart(2, '0');
  const lastDay = String(new Date(parsed.year, parsed.month, 0).getDate()).padStart(2, '0');
  return `01/${mm}/${parsed.year} – ${lastDay}/${mm}/${parsed.year}`;
};

export default function SalaryComponentsView() {
  const [activeTab, setActiveTab] = useState('payroll');

  // Kỳ lương & dữ liệu chi tiết
  const [periods, setPeriods] = useState([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState('');
  const [selectedPeriod, setSelectedPeriod] = useState(null);
  const [details, setDetails] = useState([]);
  const [departments, setDepartments] = useState([]);

  // Bộ lọc & tìm kiếm
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  // Trạng thái thao tác
  const [loadingPeriods, setLoadingPeriods] = useState(true);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const [locking, setLocking] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  // Thông báo
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [bannerError, setBannerError] = useState('');

  // Modal Tạo kỳ lương mới
  const [createPeriodOpen, setCreatePeriodOpen] = useState(false);
  const [newPeriodMonth, setNewPeriodMonth] = useState(() => suggestNextPeriodFromList([]).monthInput);
  const [newPeriodCode, setNewPeriodCode] = useState(() => suggestNextPeriodFromList([]).periodCode);
  const [newPeriodName, setNewPeriodName] = useState(() => suggestNextPeriodFromList([]).periodName);
  const [newPeriodStdDays, setNewPeriodStdDays] = useState(() => suggestNextPeriodFromList([]).standardWorkDays);
  const [periodNameCustom, setPeriodNameCustom] = useState(false);
  const [stdDaysCustom, setStdDaysCustom] = useState(false);
  const [confirmSameMonthOpen, setConfirmSameMonthOpen] = useState(false);
  const [creatingPeriod, setCreatingPeriod] = useState(false);
  const [createPeriodError, setCreatePeriodError] = useState('');

  // Modal Xác nhận khóa / mở khóa & xóa kỳ lương
  const [lockModalOpen, setLockModalOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletingPeriod, setDeletingPeriod] = useState(false);

  // Modal Chỉnh sửa thành phần lương
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingRow, setEditingRow] = useState(null);
  const [autoActualBase, setAutoActualBase] = useState(true);
  const [editForm, setEditForm] = useState({
    BaseSalary: 0,
    ActualWorkDays: 26,
    PaidLeaveDays: 0,
    UnpaidLeaveDays: 0,
    OvertimeHours: 0,
    ActualBaseSalary: 0,
    TotalAllowance: 0,
    OvertimePay: 0,
    BhxhDeduction: 0,
    BhytDeduction: 0,
    BhtnDeduction: 0,
    PersonalTaxDeduction: 0
  });
  const [editError, setEditError] = useState('');

  // Công cụ quy đổi nhanh Gross <-> Net (Tab 2)
  const [calcInput, setCalcInput] = useState(30000000);
  const [calcType, setCalcType] = useState('gross');
  const [calcNpt, setCalcNpt] = useState(0);
  const [calcBhBase, setCalcBhBase] = useState(30000000);

  const showToast = (msg, isError = false) => {
    if (isError) {
      setBannerError(msg);
      setBannerSuccess('');
    } else {
      setBannerSuccess(msg);
      setBannerError('');
      setTimeout(() => setBannerSuccess(''), 5000);
    }
  };

  // Tải danh sách kỳ lương & phòng ban
  const loadInitialMetadata = useCallback(async (preferredPeriodId = null) => {
    try {
      setLoadingPeriods(true);
      const [periodsList, deptsList] = await Promise.all([
        PayrollService.getPeriods(),
        PayrollService.getDepartments().catch(() => [])
      ]);

      const safePeriods = Array.isArray(periodsList) ? periodsList : [];
      setPeriods(safePeriods);
      if (Array.isArray(deptsList)) {
        setDepartments(deptsList);
      }

      if (safePeriods.length > 0) {
        const nextId = preferredPeriodId
          ? String(preferredPeriodId)
          : selectedPeriodId && safePeriods.some((p) => String(p.PeriodId) === String(selectedPeriodId))
            ? String(selectedPeriodId)
            : String(safePeriods[0].PeriodId);
        setSelectedPeriodId(nextId);
      } else {
        setSelectedPeriodId('');
        setSelectedPeriod(null);
        setDetails([]);
      }
    } catch (err) {
      showToast(err.message || 'Không thể tải danh sách kỳ lương!', true);
    } finally {
      setLoadingPeriods(false);
    }
  }, [selectedPeriodId]);

  useEffect(() => {
    loadInitialMetadata();
  }, []);

  // Tải danh sách chi tiết bảng lương theo kỳ
  const loadPeriodDetails = useCallback(async (periodIdArg = selectedPeriodId, deptArg = departmentFilter, searchArg = searchTerm) => {
    if (!periodIdArg) {
      setDetails([]);
      setSelectedPeriod(null);
      return;
    }

    try {
      setLoadingDetails(true);
      const res = await PayrollService.getPayrollDetails({
        periodId: periodIdArg,
        departmentId: deptArg,
        search: searchArg
      });

      const payload = res?.data || {};
      setSelectedPeriod(payload.period || null);
      setDetails(Array.isArray(payload.details) ? payload.details : []);
    } catch (err) {
      showToast(err.message || 'Lỗi tải chi tiết thành phần lương!', true);
    } finally {
      setLoadingDetails(false);
    }
  }, [selectedPeriodId, departmentFilter, searchTerm]);

  useEffect(() => {
    if (selectedPeriodId) {
      loadPeriodDetails(selectedPeriodId, departmentFilter, searchTerm);
    }
  }, [selectedPeriodId, departmentFilter]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    loadPeriodDetails(selectedPeriodId, departmentFilter, searchTerm);
  };

  // Mở Modal tạo kỳ lương với gợi ý thông minh từ kỳ gần nhất trong DB hoặc tháng hiện tại
  const handleOpenCreatePeriodModal = useCallback(() => {
    const suggestion = suggestNextPeriodFromList(periods);
    setNewPeriodMonth(suggestion.monthInput);
    setNewPeriodCode(suggestion.periodCode);
    setNewPeriodName(suggestion.periodName);
    setNewPeriodStdDays(suggestion.standardWorkDays);
    setPeriodNameCustom(false);
    setStdDaysCustom(false);
    setConfirmSameMonthOpen(false);
    setCreatePeriodError('');
    setCreatePeriodOpen(true);
  }, [periods]);

  // Chọn Tháng/Năm trong Modal -> đồng bộ PeriodCode, PeriodName, StandardWorkDays
  const handleChangeNewPeriodMonth = (ymValue) => {
    setNewPeriodMonth(ymValue);
    setCreatePeriodError('');
    const m = String(ymValue || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return;
    const year = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const mm = String(month).padStart(2, '0');

    setNewPeriodCode(`PR-${year}-${mm}`);
    if (!periodNameCustom) {
      setNewPeriodName(`Kỳ lương tháng ${mm}/${year}`);
    }
    if (!stdDaysCustom) {
      setNewPeriodStdDays(calcStandardWorkDaysInMonth(year, month));
    }
  };

  // Nhập PeriodCode -> tự phân tích YYYY-MM và đồng bộ Tháng/Năm, Tên kỳ, Công chuẩn
  const handleChangeNewPeriodCode = (rawCode) => {
    setNewPeriodCode(rawCode);
    setCreatePeriodError('');
    const parsed = parsePeriodYearMonth(rawCode, '');
    if (!parsed) return;

    const mm = String(parsed.month).padStart(2, '0');
    const nextYmInput = `${parsed.year}-${mm}`;
    const isMonthChanged = nextYmInput !== newPeriodMonth;
    setNewPeriodMonth(nextYmInput);

    if (!periodNameCustom || isMonthChanged) {
      setNewPeriodName(`Kỳ lương tháng ${mm}/${parsed.year}`);
      if (isMonthChanged) setPeriodNameCustom(false);
    }
    if (!stdDaysCustom || isMonthChanged) {
      setNewPeriodStdDays(calcStandardWorkDaysInMonth(parsed.year, parsed.month));
      if (isMonthChanged) setStdDaysCustom(false);
    }
  };

  // Kiểm tra trùng PeriodCode hoặc trùng tháng với kỳ khác (kỳ bổ sung)
  const createPeriodValidation = useMemo(() => {
    const trimmedCode = String(newPeriodCode || '').trim();
    const lowerCode = trimmedCode.toLowerCase();

    const duplicateCodePeriod = trimmedCode
      ? periods.find((p) => String(p.PeriodCode || '').trim().toLowerCase() === lowerCode) || null
      : null;

    const targetYm = parsePeriodYearMonth(trimmedCode, newPeriodName);
    const sameMonthPeriods =
      !duplicateCodePeriod && targetYm && trimmedCode
        ? periods.filter((p) => {
            const pm = parsePeriodYearMonth(p.PeriodCode, p.PeriodName);
            return (
              pm &&
              pm.year === targetYm.year &&
              pm.month === targetYm.month &&
              String(p.PeriodCode || '').trim().toLowerCase() !== lowerCode
            );
          })
        : [];

    return {
      trimmedCode,
      targetYm,
      duplicateCodePeriod,
      sameMonthPeriods
    };
  }, [newPeriodCode, newPeriodName, periods]);

  const executeCreatePeriod = async () => {
    setCreatePeriodError('');
    try {
      setCreatingPeriod(true);
      const res = await PayrollService.createPeriod({
        PeriodCode: newPeriodCode.trim(),
        PeriodName: newPeriodName.trim(),
        StandardWorkDays: Number(newPeriodStdDays)
      });

      const created = res?.data;
      setConfirmSameMonthOpen(false);
      setCreatePeriodOpen(false);
      showToast(res?.message || `Đã tạo kỳ lương "${created?.PeriodName}" thành công!`);
      await loadInitialMetadata(created?.PeriodId);
      if (created?.PeriodId) {
        await loadPeriodDetails(String(created.PeriodId), departmentFilter, searchTerm);
      }
    } catch (err) {
      setConfirmSameMonthOpen(false);
      setCreatePeriodError(err.message || 'Không thể tạo kỳ lương mới!');
    } finally {
      setCreatingPeriod(false);
    }
  };

  // Tạo kỳ lương mới (kiểm tra trùng lặp trước khi gọi API)
  const handleCreatePeriod = async (e) => {
    e.preventDefault();
    setCreatePeriodError('');

    if (createPeriodValidation.duplicateCodePeriod) {
      setCreatePeriodError(
        `Mã kỳ lương "${createPeriodValidation.duplicateCodePeriod.PeriodCode}" đã tồn tại trong hệ thống!`
      );
      return;
    }

    if (createPeriodValidation.sameMonthPeriods.length > 0 && !confirmSameMonthOpen) {
      setConfirmSameMonthOpen(true);
      return;
    }

    await executeCreatePeriod();
  };

  // Tính lương kỳ này (truy vấn đúng khoảng [startDate, endDate] của tháng, không fallback 26/26)
  const handleCalculatePeriod = async () => {
    if (!selectedPeriodId) return;
    try {
      setCalculating(true);
      const res = await PayrollService.calculatePeriodById(selectedPeriodId);
      showToast(res?.message || 'Đã tính toán bảng lương kỳ thành công!');
      await loadInitialMetadata(selectedPeriodId);
      await loadPeriodDetails(selectedPeriodId, departmentFilter, searchTerm);
    } catch (err) {
      showToast(err.message || 'Lỗi khi tính lương kỳ này!', true);
    } finally {
      setCalculating(false);
    }
  };

  // Khóa / Mở khóa kỳ lương
  const handleConfirmToggleLock = async () => {
    if (!selectedPeriod) return;
    try {
      setLocking(true);
      const targetLock = !selectedPeriod.IsLocked;
      const res = await PayrollService.togglePeriodLockById(selectedPeriod.PeriodId, targetLock);
      setLockModalOpen(false);
      showToast(res?.message || (targetLock ? 'Đã khóa kỳ lương!' : 'Đã mở khóa kỳ lương!'));
      await loadInitialMetadata(selectedPeriod.PeriodId);
      await loadPeriodDetails(selectedPeriod.PeriodId, departmentFilter, searchTerm);
    } catch (err) {
      showToast(err.message || 'Không thể thay đổi trạng thái khóa kỳ lương!', true);
    } finally {
      setLocking(false);
    }
  };

  // Xóa kỳ lương đang chọn (chỉ cho phép khi kỳ đang mở)
  const handleConfirmDeletePeriod = async () => {
    if (!selectedPeriod) return;
    if (selectedPeriod.IsLocked) {
      setDeleteModalOpen(false);
      showToast('Kỳ lương đang ở trạng thái Đã khóa sổ, vui lòng mở khóa trước khi xóa!', true);
      return;
    }

    try {
      setDeletingPeriod(true);
      const res = await PayrollService.deletePeriod(selectedPeriod.PeriodId);
      setDeleteModalOpen(false);
      setSelectedPeriodId('');
      setSelectedPeriod(null);
      setDetails([]);
      showToast(res?.message || `Đã xóa kỳ lương "[${selectedPeriod.PeriodCode}] ${selectedPeriod.PeriodName}" thành công!`);
      await loadInitialMetadata();
    } catch (err) {
      setDeleteModalOpen(false);
      showToast(err.message || 'Không thể xóa kỳ lương!', true);
    } finally {
      setDeletingPeriod(false);
    }
  };

  // Mở modal chỉnh sửa dòng chi tiết
  const handleOpenEditModal = (row) => {
    if (row.IsLocked || selectedPeriod?.IsLocked) return;
    setEditingRow(row);
    setAutoActualBase(true);
    setEditForm({
      BaseSalary: Number(row.BaseSalary) || 0,
      ActualWorkDays: Number(row.ActualWorkDays) || 0,
      PaidLeaveDays: Number(row.PaidLeaveDays) || 0,
      UnpaidLeaveDays: Number(row.UnpaidLeaveDays) || 0,
      OvertimeHours: Number(row.OvertimeHours) || 0,
      ActualBaseSalary: Number(row.ActualBaseSalary) || 0,
      TotalAllowance: Number(row.TotalAllowance) || 0,
      OvertimePay: Number(row.OvertimePay) || 0,
      BhxhDeduction: Number(row.BhxhDeduction) || 0,
      BhytDeduction: Number(row.BhytDeduction) || 0,
      BhtnDeduction: Number(row.BhtnDeduction) || 0,
      PersonalTaxDeduction: Number(row.PersonalTaxDeduction) || 0
    });
    setEditError('');
    setEditModalOpen(true);
  };

  // Xem trước công thức Gross -> Khấu trừ -> Net theo thời gian thực
  const editPreview = useMemo(() => {
    const stdDays = Number(selectedPeriod?.StandardWorkDays || editingRow?.StandardWorkDays || 26);
    const base = Math.max(0, Number(editForm.BaseSalary) || 0);
    const actualDays = Math.max(0, Number(editForm.ActualWorkDays) || 0);
    const paidLeave = Math.max(0, Number(editForm.PaidLeaveDays) || 0);
    const paidTotal = actualDays + paidLeave;

    const computedActualBase =
      Math.abs(paidTotal - stdDays) < 0.001
        ? Math.round(base)
        : Math.round((base / Math.max(1, stdDays)) * paidTotal);

    const actualBaseSalary = autoActualBase
      ? computedActualBase
      : Math.max(0, Math.round(Number(editForm.ActualBaseSalary) || 0));

    const allowance = Math.max(0, Number(editForm.TotalAllowance) || 0);
    const otPay = Math.max(0, Number(editForm.OvertimePay) || 0);
    const totalGross = Math.round(actualBaseSalary + allowance + otPay);

    const bhxh = Math.max(0, Number(editForm.BhxhDeduction) || 0);
    const bhyt = Math.max(0, Number(editForm.BhytDeduction) || 0);
    const bhtn = Math.max(0, Number(editForm.BhtnDeduction) || 0);
    const tax = Math.max(0, Number(editForm.PersonalTaxDeduction) || 0);

    const totalInsurance = Math.round(bhxh + bhyt + bhtn);
    const totalDeductions = Math.round(totalInsurance + tax);
    const netSalary = Math.round(totalGross - totalDeductions);

    return {
      standardWorkDays: stdDays,
      actualBaseSalary,
      totalGross,
      totalInsurance,
      totalDeductions,
      netSalary
    };
  }, [editForm, autoActualBase, selectedPeriod, editingRow]);

  // Nút tính nhanh BHXH/BHYT/BHTN & Thuế TNCN chuẩn 2026 trong modal
  const handleAutoCalcDeductionsInModal = () => {
    if (!editingRow) return;
    const base = Math.max(0, Number(editForm.BaseSalary) || 0);
    const insSalary = Number(editingRow.InsuranceSalary) > 0 ? Number(editingRow.InsuranceSalary) : base;
    const stdDays = Number(selectedPeriod?.StandardWorkDays || editingRow.StandardWorkDays || 26);
    const paidTotal = (Number(editForm.ActualWorkDays) || 0) + (Number(editForm.PaidLeaveDays) || 0);

    let bhxh = 0;
    let bhyt = 0;
    let bhtn = 0;
    if (insSalary > 0 && paidTotal >= stdDays / 2) {
      const bx = Math.min(insSalary, TAX_2026.BASE_INS_CAP);
      const bt = Math.min(insSalary, TAX_2026.UNEMP_INS_CAP);
      bhxh = Math.round(bx * TAX_2026.BHXH_RATE);
      bhyt = Math.round(bx * TAX_2026.BHYT_RATE);
      bhtn = Math.round(bt * TAX_2026.BHTN_RATE);
    }

    const totalIns = bhxh + bhyt + bhtn;
    const allowance = Math.max(0, Number(editForm.TotalAllowance) || 0);
    const otPay = Math.max(0, Number(editForm.OvertimePay) || 0);
    const exemptAllow = Math.min(allowance, 730000);
    const exemptOt = otPay > 0 ? Math.round(otPay / 3) : 0;

    const assessable = Math.max(0, editPreview.totalGross - exemptAllow - exemptOt);
    const dependents = Number(editingRow.DependentsCount) || 0;
    const familyDeduction = TAX_2026.PERSONAL_DEDUCTION + dependents * TAX_2026.DEPENDENT_DEDUCTION;
    const taxableIncome = Math.max(0, assessable - totalIns - familyDeduction);
    const tax = calculateTax2026(taxableIncome);

    setEditForm((prev) => ({
      ...prev,
      BhxhDeduction: bhxh,
      BhytDeduction: bhyt,
      BhtnDeduction: bhtn,
      PersonalTaxDeduction: tax
    }));
  };

  // Lưu thay đổi thành phần lương nhân viên
  const handleSaveEditDetail = async (e) => {
    e.preventDefault();
    if (!editingRow) return;
    setEditError('');

    try {
      setSavingEdit(true);
      const res = await PayrollService.updatePayrollDetail(editingRow.DetailId, {
        ...editForm,
        ActualBaseSalary: editPreview.actualBaseSalary
      });

      setEditModalOpen(false);
      setEditingRow(null);
      showToast(res?.message || 'Đã cập nhật thành phần lương và đồng bộ tổng kỳ!');
      await loadInitialMetadata(selectedPeriodId);
      await loadPeriodDetails(selectedPeriodId, departmentFilter, searchTerm);
    } catch (err) {
      setEditError(err.message || 'Không thể lưu cập nhật thành phần lương!');
    } finally {
      setSavingEdit(false);
    }
  };

  // Tổng hợp KPI & Footer bảng
  const totals = useMemo(() => {
    return details.reduce(
      (acc, r) => {
        acc.actualBase += Number(r.ActualBaseSalary) || 0;
        acc.allowance += Number(r.TotalAllowance) || 0;
        acc.overtimePay += Number(r.OvertimePay) || 0;
        acc.gross += Number(r.TotalGrossSalary) || 0;
        acc.bhxh += Number(r.BhxhDeduction) || 0;
        acc.bhyt += Number(r.BhytDeduction) || 0;
        acc.bhtn += Number(r.BhtnDeduction) || 0;
        acc.insurance += Number(r.TotalInsurance) || 0;
        acc.tax += Number(r.PersonalTaxDeduction) || 0;
        acc.deductions += Number(r.TotalDeductions) || 0;
        acc.net += Number(r.NetSalary) || 0;
        return acc;
      },
      {
        actualBase: 0,
        allowance: 0,
        overtimePay: 0,
        gross: 0,
        bhxh: 0,
        bhyt: 0,
        bhtn: 0,
        insurance: 0,
        tax: 0,
        deductions: 0,
        net: 0
      }
    );
  }, [details]);

  // Kết quả công cụ quy đổi nhanh Gross <-> Net (Tab 2)
  const grossNetResult = useMemo(() => {
    const fromGross = (g, bh) => {
      const bBase = Math.min(bh || g, TAX_2026.BASE_INS_CAP);
      const btBase = Math.min(bh || g, TAX_2026.UNEMP_INS_CAP);
      const bhxh = Math.round(bBase * TAX_2026.BHXH_RATE);
      const bhyt = Math.round(bBase * TAX_2026.BHYT_RATE);
      const bhtn = Math.round(btBase * TAX_2026.BHTN_RATE);
      const bhNLD = bhxh + bhyt + bhtn;
      const giamTru = TAX_2026.PERSONAL_DEDUCTION + calcNpt * TAX_2026.DEPENDENT_DEDUCTION;
      const tnTinhThue = Math.max(0, g - bhNLD - giamTru);
      const thue = calculateTax2026(tnTinhThue);
      const net = g - bhNLD - thue;
      const bhDN = Math.round(bBase * 0.175 + bBase * 0.03 + btBase * 0.01 + bBase * 0.02);
      return { gross: g, bhNLD, bhxh, bhyt, bhtn, giamTru, tnTinhThue, thue, net, bhDN, chiPhiDN: g + bhDN };
    };

    if (calcType === 'gross') return fromGross(calcInput, calcBhBase);
    let lo = calcInput;
    let hi = calcInput * 2 + 10000000;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (fromGross(mid, calcBhBase).net < calcInput) lo = mid;
      else hi = mid;
    }
    return fromGross(Math.round(hi), calcBhBase);
  }, [calcInput, calcType, calcNpt, calcBhBase]);

  const isPeriodLocked = Boolean(selectedPeriod?.IsLocked);
  const isUnfiltered = departmentFilter === 'ALL' && !searchTerm.trim();
  const kpiGross = selectedPeriod && isUnfiltered ? selectedPeriod.TotalGrossPay : totals.gross;
  const kpiNet = selectedPeriod && isUnfiltered ? selectedPeriod.TotalNetPay : totals.net;

  return (
    <div className="salary-components-container">
      {/* Header */}
      <div className="ph">
        <div>
          <h1>Quản lý thành phần lương &amp; Kỳ tính lương</h1>
          <p>
            Thiết lập kỳ lương, tổng hợp lương Gross/Net, phụ cấp, tăng ca, trích nộp BHXH/BHYT/BHTN và thuế TNCN theo từng nhân sự
          </p>
        </div>
        <div className="ph-tools">
          <button
            type="button"
            className="btn"
            onClick={() => {
              loadInitialMetadata(selectedPeriodId);
              if (selectedPeriodId) loadPeriodDetails(selectedPeriodId, departmentFilter, searchTerm);
            }}
            disabled={loadingPeriods || loadingDetails}
          >
            <RefreshCw size={15} className={loadingDetails ? 'spin' : ''} />
            <span>Làm mới</span>
          </button>
          <button type="button" className="btn pri" onClick={handleOpenCreatePeriodModal}>
            <Plus size={15} />
            <span>Tạo kỳ lương</span>
          </button>
        </div>
      </div>

      {/* Tabs chuyển đổi */}
      <div className="sc-tabs">
        <button
          type="button"
          className={`sc-tab-btn ${activeTab === 'payroll' ? 'active' : ''}`}
          onClick={() => setActiveTab('payroll')}
        >
          <Wallet size={15} />
          <span>Quản lý thành phần lương theo kỳ</span>
        </button>
        <button
          type="button"
          className={`sc-tab-btn ${activeTab === 'simulator' ? 'active' : ''}`}
          onClick={() => setActiveTab('simulator')}
        >
          <Calculator size={15} />
          <span>Công cụ quy đổi nhanh Gross ⇄ Net</span>
        </button>
      </div>

      {bannerSuccess && (
        <div className="sc-alert success">
          <CheckCircle2 size={17} />
          <span>{bannerSuccess}</span>
        </div>
      )}

      {bannerError && (
        <div className="sc-alert error">
          <AlertCircle size={17} />
          <span>{bannerError}</span>
        </div>
      )}

      {activeTab === 'payroll' ? (
        <>
          {/* Thanh điều khiển Kỳ lương */}
          <div className="sc-period-bar">
            <div className="sc-period-left">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, fontSize: '13.5px', color: '#0f172a' }}>
                <Calendar size={17} style={{ color: '#0f766e' }} />
                <span>Kỳ lương:</span>
              </div>

              <select
                className="inp"
                style={{ minWidth: '260px', fontWeight: 600 }}
                value={selectedPeriodId}
                onChange={(e) => setSelectedPeriodId(e.target.value)}
                disabled={loadingPeriods || periods.length === 0}
              >
                {periods.length === 0 ? (
                  <option value="">-- Chưa có kỳ lương nào --</option>
                ) : (
                  periods.map((p) => (
                    <option key={p.PeriodId} value={p.PeriodId}>
                      [{p.PeriodCode}] {p.PeriodName} ({p.IsLocked ? 'Đã khóa' : 'Đang mở'})
                    </option>
                  ))
                )}
              </select>

              {selectedPeriod && (
                <>
                  <span className={`badge ${isPeriodLocked ? 'b-red' : 'b-green'}`}>
                    {isPeriodLocked ? <Lock size={12} /> : <Unlock size={12} />}
                    <span>{isPeriodLocked ? 'Đã khóa' : 'Đang mở'}</span>
                  </span>
                  <span className="badge b-p">
                    Công chuẩn: <b>{selectedPeriod.StandardWorkDays}</b> ngày
                  </span>
                  {getPeriodDisplayRange(selectedPeriod) && (
                    <span className="badge" style={{ background: '#f1f5f9', color: '#334155', borderColor: '#cbd5e1' }}>
                      Chu kỳ công: <b>{getPeriodDisplayRange(selectedPeriod)}</b>
                    </span>
                  )}
                </>
              )}
            </div>

            {selectedPeriod && (
              <div className="sc-period-actions">
                <button
                  type="button"
                  className="btn teal"
                  onClick={handleCalculatePeriod}
                  disabled={calculating || isPeriodLocked}
                  title={isPeriodLocked ? 'Kỳ lương đã bị khóa, mở khóa để tính lại' : 'Tính toán và đồng bộ bảng lương kỳ từ dữ liệu thực tế'}
                >
                  <Sparkles size={15} className={calculating ? 'spin' : ''} />
                  <span>{calculating ? 'Đang tính lương...' : 'Tính lương kỳ này'}</span>
                </button>

                <button
                  type="button"
                  className="btn"
                  onClick={() => setLockModalOpen(true)}
                  disabled={locking}
                >
                  {isPeriodLocked ? <Unlock size={15} /> : <Lock size={15} />}
                  <span>{isPeriodLocked ? 'Đã khóa (Mở khóa)' : 'Khóa kỳ lương'}</span>
                </button>

                <button
                  type="button"
                  className="btn danger"
                  onClick={() => setDeleteModalOpen(true)}
                  disabled={isPeriodLocked || deletingPeriod || calculating}
                  title={isPeriodLocked ? 'Kỳ lương đã khóa sổ, mở khóa trước khi xóa' : 'Xóa kỳ lương này và toàn bộ chi tiết lương bên trong'}
                >
                  <Trash2 size={15} />
                  <span>Xóa kỳ lương</span>
                </button>
              </div>
            )}
          </div>

          {/* Cảnh báo khi kỳ lương đã bị khóa */}
          {selectedPeriod && isPeriodLocked && (
            <div className="sc-alert warning">
              <AlertTriangle size={17} />
              <span>
                Kỳ lương <b>[{selectedPeriod.PeriodCode}] {selectedPeriod.PeriodName}</b> đang ở trạng thái <b>Đã khóa</b>. Mọi thao tác chỉnh sửa thành phần lương và tính toán lại tạm thời bị vô hiệu hóa để bảo toàn số liệu.
              </span>
            </div>
          )}

          {/* 4 KPI Cards */}
          <div className="grid c4">
            <StatCard
              title="TỔNG LƯƠNG GROSS KỲ"
              value={formatMoney(kpiGross)}
              unit="đ"
              subtext="Lương CB thực tế + Phụ cấp + Tăng ca"
              icon={TrendingUp}
              color="#2563eb"
              bg="#dbeafe"
            />

            <StatCard
              title="TỔNG KHẤU TRỪ (BH & THUẾ)"
              value={formatMoney(totals.deductions)}
              unit="đ"
              subtext={`BH (NLĐ): ${formatMoney(totals.insurance)} · Thuế TNCN: ${formatMoney(totals.tax)}`}
              icon={Shield}
              color="#7c3aed"
              bg="#ede9fe"
            />

            <StatCard
              title="TỔNG LƯƠNG NET THỰC CHI"
              value={formatMoney(kpiNet)}
              unit="đ"
              subtext="Thực lĩnh sau giảm trừ BHXH/BHYT/BHTN & Thuế"
              icon={DollarSign}
              color="#0f766e"
              bg="#ccfbf1"
            />

            <StatCard
              title="TỔNG SỐ NHÂN SỰ"
              value={String(details.length)}
              unit="người"
              subtext={selectedPeriod ? `${selectedPeriod.PeriodCode} · ${selectedPeriod.PeriodName}` : 'Chưa chọn kỳ'}
              icon={Users}
              color="#d97706"
              bg="#fef3c7"
            />
          </div>

          {/* Bộ lọc & Bảng chi tiết thành phần lương */}
          <div className="tbl-card">
            <div className="tbl-tools">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, fontSize: '13px', color: '#334155' }}>
                <Filter size={15} style={{ color: '#0f766e' }} />
                <span>Bộ lọc:</span>
              </div>

              <select
                className="inp"
                style={{ minWidth: '210px' }}
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
              >
                <option value="ALL">-- Tất cả phòng ban --</option>
                {departments.map((d) => (
                  <option key={d.DepartmentId} value={d.DepartmentId}>
                    {d.DepartmentName}
                  </option>
                ))}
              </select>

              <form onSubmit={handleSearchSubmit} className="search">
                <Search size={15} />
                <input
                  className="inp"
                  placeholder="Tìm mã NV hoặc họ tên..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </form>

              <button type="button" className="btn sm" onClick={() => loadPeriodDetails(selectedPeriodId, departmentFilter, searchTerm)}>
                Tìm kiếm
              </button>

              <span className="muted small" style={{ marginLeft: 'auto' }}>
                Hiển thị <b>{details.length}</b> nhân sự
              </span>
            </div>

            <div className="tbl-wrap">
              <table className="tbl compact">
                <thead>
                  <tr>
                    <th>NHÂN VIÊN</th>
                    <th>PHÒNG BAN</th>
                    <th className="c">NGÀY CÔNG</th>
                    <th className="r">LƯƠNG CƠ BẢN</th>
                    <th className="r">PHỤ CẤP</th>
                    <th className="r">TĂNG CA (OT)</th>
                    <th className="r">TỔNG GROSS</th>
                    <th>KHẤU TRỪ (BHXH / BHYT / BHTN / THUẾ)</th>
                    <th className="r">LƯƠNG NET</th>
                    <th className="c">THAO TÁC</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingPeriods || loadingDetails ? (
                    <tr>
                      <td colSpan="10" style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>
                        <RefreshCw size={22} className="spin" style={{ margin: '0 auto 8px', color: '#0f766e' }} />
                        <div>Đang tải dữ liệu thành phần lương...</div>
                      </td>
                    </tr>
                  ) : !selectedPeriod ? (
                    <EmptyState
                      isTable
                      colSpan={10}
                      icon={Calendar}
                      title="Chưa có kỳ tính lương nào"
                      description="Hãy bấm Tạo kỳ lương (VD: PR-2026-12) để khởi tạo và quản lý thành phần lương cho nhân sự."
                      actionLabel="Tạo kỳ lương"
                      onAction={handleOpenCreatePeriodModal}
                    />
                  ) : details.length === 0 ? (
                    <EmptyState
                      isTable
                      colSpan={10}
                      icon={Users}
                      title={`Kỳ "${selectedPeriod.PeriodName}" chưa có chi tiết lương`}
                      description='Bấm "Tính lương kỳ này" để hệ thống tổng hợp công thực tế, nghỉ phép và OT trong đúng tháng của kỳ (mặc định 0 công nếu tháng chưa có dữ liệu chấm công).'
                      actionLabel={isPeriodLocked ? undefined : 'Tính lương kỳ này'}
                      onAction={isPeriodLocked ? undefined : handleCalculatePeriod}
                      onRefresh={() => loadPeriodDetails(selectedPeriodId, departmentFilter, searchTerm)}
                    />
                  ) : (
                    details.map((row) => (
                      <tr key={row.DetailId}>
                        <td>
                          <div className="who">
                            <span className="avatar">
                              {(row.FullName || 'N').split(' ').slice(-1)[0]?.[0] || 'N'}
                            </span>
                            <div>
                              <b>{row.FullName}</b>
                              <small>{row.EmployeeCode} · {row.PositionName || 'Nhân viên'}</small>
                            </div>
                          </div>
                        </td>

                        <td>
                          <span style={{ fontWeight: 500, color: '#334155' }}>
                            {row.DepartmentName || 'Chưa phân phòng'}
                          </span>
                        </td>

                        <td className="c">
                          <div style={{ fontWeight: 700, color: '#0f172a' }}>
                            {row.ActualWorkDays} / {row.StandardWorkDays}
                          </div>
                          <div style={{ fontSize: '11px', color: '#64748b' }}>
                            Phép: {row.PaidLeaveDays} · KL: {row.UnpaidLeaveDays}
                          </div>
                        </td>

                        <td className="r">
                          <div style={{ fontWeight: 700, color: '#0f172a' }}>
                            {formatMoney(row.ActualBaseSalary)}
                          </div>
                          <div style={{ fontSize: '11px', color: '#64748b' }}>
                            CB: {formatMoney(row.BaseSalary)}
                          </div>
                        </td>

                        <td className="r">
                          <span style={{ fontWeight: 600, color: '#0369a1' }}>
                            {formatMoney(row.TotalAllowance)}
                          </span>
                        </td>

                        <td className="r">
                          <div style={{ fontWeight: 600, color: '#d97706' }}>
                            {formatMoney(row.OvertimePay)}
                          </div>
                          <div style={{ fontSize: '11px', color: '#64748b' }}>
                            {row.OvertimeHours} giờ
                          </div>
                        </td>

                        <td className="r">
                          <span style={{ fontWeight: 700, color: '#1d4ed8' }}>
                            {formatMoney(row.TotalGrossSalary)}
                          </span>
                        </td>

                        <td>
                          <div className="sc-deduction-stack">
                            <div className="sc-deduction-line">
                              <span>BHXH / BHYT / BHTN:</span>
                              <strong>
                                {formatMoney(row.BhxhDeduction)} / {formatMoney(row.BhytDeduction)} / {formatMoney(row.BhtnDeduction)}
                              </strong>
                            </div>
                            <div className="sc-deduction-line">
                              <span>Thuế TNCN:</span>
                              <strong style={{ color: '#dc2626' }}>-{formatMoney(row.PersonalTaxDeduction)}</strong>
                            </div>
                          </div>
                        </td>

                        <td className="r">
                          <span style={{ fontWeight: 800, fontSize: '13.5px', color: '#0f766e' }}>
                            {formatVND(row.NetSalary)}
                          </span>
                        </td>

                        <td className="c">
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => handleOpenEditModal(row)}
                            disabled={isPeriodLocked || row.IsLocked}
                            title={isPeriodLocked ? 'Kỳ lương đã khóa' : 'Chỉnh sửa thành phần lương'}
                          >
                            <Edit3 size={13} />
                            <span>Chỉnh sửa</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {details.length > 0 && (
                  <tfoot>
                    <tr>
                      <td colSpan="3">TỔNG CỘNG ({details.length} nhân sự)</td>
                      <td className="r">{formatMoney(totals.actualBase)}</td>
                      <td className="r">{formatMoney(totals.allowance)}</td>
                      <td className="r">{formatMoney(totals.overtimePay)}</td>
                      <td className="r" style={{ color: '#1d4ed8' }}>{formatMoney(totals.gross)}</td>
                      <td className="r" style={{ color: '#dc2626' }}>-{formatMoney(totals.deductions)}</td>
                      <td className="r" style={{ color: '#0f766e', fontSize: '14px' }}>{formatVND(totals.net)}</td>
                      <td></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </>
      ) : (
        /* Tab 2: Công cụ quy đổi nhanh Gross <-> Net */
        <div className="gross-net-card" style={{ maxWidth: '640px' }}>
          <div className="card-h">
            <h3>Công cụ tính nhanh Gross ⇄ Net (Biểu thuế 2026)</h3>
            <span className="badge b-p">Tham chiếu</span>
          </div>
          <div className="card-b">
            <div className="form">
              <label className="field full">
                <span>Số tiền quy đổi (VNĐ):</span>
                <input
                  type="number"
                  step="500000"
                  className="inp num"
                  value={calcInput}
                  onChange={(e) => setCalcInput(parseFloat(e.target.value) || 0)}
                />
              </label>

              <label className="field">
                <span>Loại lương nhập vào:</span>
                <select className="inp" value={calcType} onChange={(e) => setCalcType(e.target.value)}>
                  <option value="gross">Lương Gross</option>
                  <option value="net">Lương Net</option>
                </select>
              </label>

              <label className="field">
                <span>Số người phụ thuộc (NPT):</span>
                <input
                  type="number"
                  min="0"
                  className="inp num"
                  value={calcNpt}
                  onChange={(e) => setCalcNpt(parseInt(e.target.value, 10) || 0)}
                />
              </label>

              <label className="field full">
                <span>Mức lương đóng bảo hiểm:</span>
                <input
                  type="number"
                  className="inp num"
                  value={calcBhBase}
                  onChange={(e) => setCalcBhBase(parseFloat(e.target.value) || 0)}
                />
                <small>Trần BHXH/BHYT = 50.600.000 đ (20 lần lương cơ sở 2.53tr)</small>
              </label>
            </div>

            <div className="gross-net-calculator-box mt">
              <div className="calc-breakdown-row"><span>Lương Gross</span><b>{formatVND(grossNetResult.gross)}</b></div>
              <div className="calc-breakdown-row"><span>Bảo hiểm NLĐ (8% BHXH + 1.5% BHYT + 1% BHTN)</span><b style={{ color: '#dc2626' }}>- {formatVND(grossNetResult.bhNLD)}</b></div>
              <div className="calc-breakdown-row"><span>Giảm trừ gia cảnh ({calcNpt} NPT)</span><b>{formatVND(grossNetResult.giamTru)}</b></div>
              <div className="calc-breakdown-row"><span>Thu nhập tính thuế</span><b>{formatVND(grossNetResult.tnTinhThue)}</b></div>
              <div className="calc-breakdown-row"><span>Thuế TNCN khấu trừ</span><b style={{ color: '#dc2626' }}>- {formatVND(grossNetResult.thue)}</b></div>
              <div className="calc-breakdown-row net-highlight"><span>Lương thực nhận (Net)</span><b>{formatVND(grossNetResult.net)}</b></div>
              <div className="calc-breakdown-row"><span className="muted">Tổng chi phí doanh nghiệp (bao gồm 21.5% BH + 2% KPCĐ)</span><b className="muted">{formatVND(grossNetResult.chiPhiDN)}</b></div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Tạo kỳ lương mới */}
      {createPeriodOpen && (
        <div className="modal-wrap" onClick={() => !creatingPeriod && setCreatePeriodOpen(false)}>
          <div className="modal" style={{ maxWidth: '540px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-h">
              <Calendar size={18} style={{ color: '#0f766e' }} />
              <h3>Tạo kỳ tính lương mới</h3>
              <button
                type="button"
                className="ibtn"
                onClick={() => !creatingPeriod && setCreatePeriodOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreatePeriod}>
              <div className="modal-b">
                {createPeriodError && (
                  <div className="sc-alert error mb">
                    <AlertCircle size={16} />
                    <span>{createPeriodError}</span>
                  </div>
                )}

                {createPeriodValidation.duplicateCodePeriod && (
                  <div className="sc-alert error mb">
                    <AlertCircle size={16} style={{ flexShrink: 0 }} />
                    <span>
                      Mã kỳ lương <b>{createPeriodValidation.duplicateCodePeriod.PeriodCode}</b> đã tồn tại (
                      {createPeriodValidation.duplicateCodePeriod.PeriodName}). Vui lòng chọn mã khác hoặc thêm hậu tố
                      như <b>{createPeriodValidation.duplicateCodePeriod.PeriodCode}-BS</b> nếu tạo kỳ bổ sung.
                    </span>
                  </div>
                )}

                {createPeriodValidation.sameMonthPeriods.length > 0 && (
                  <div className="sc-alert warning mb">
                    <AlertTriangle size={17} style={{ flexShrink: 0 }} />
                    <span>
                      Tháng{' '}
                      <b>
                        {String(createPeriodValidation.targetYm.month).padStart(2, '0')}/
                        {createPeriodValidation.targetYm.year}
                      </b>{' '}
                      đã có kỳ lương trước đó (
                      {createPeriodValidation.sameMonthPeriods
                        .map((p) => `[${p.PeriodCode}] ${p.PeriodName}`)
                        .join(', ')}
                      ). Nếu tạo kỳ bổ sung, hệ thống sẽ hỏi xác nhận trước khi lưu.
                    </span>
                  </div>
                )}

                <div className="form">
                  <label className="field">
                    <span>Chọn nhanh Tháng / Năm</span>
                    <input
                      type="month"
                      className="inp"
                      value={newPeriodMonth}
                      onChange={(e) => handleChangeNewPeriodMonth(e.target.value)}
                    />
                  </label>

                  <label className="field">
                    <span>Mã kỳ lương (PeriodCode) <i className="req">*</i></span>
                    <input
                      className="inp"
                      required
                      placeholder="VD: PR-2026-12 hoặc PR-2026-12-BS"
                      value={newPeriodCode}
                      onChange={(e) => handleChangeNewPeriodCode(e.target.value)}
                    />
                  </label>

                  <div className="field full" style={{ marginTop: '-6px' }}>
                    <small style={{ color: '#64748b' }}>
                      Nhập định dạng <code>PR-YYYY-MM</code> để tự động cập nhật Tên kỳ &amp; Công chuẩn (trừ Chủ nhật). Có thể thêm hậu tố (VD: <code>-BS</code>) cho kỳ bổ sung.
                    </small>
                  </div>

                  <label className="field full">
                    <span>Tên kỳ lương (PeriodName) <i className="req">*</i></span>
                    <input
                      className="inp"
                      required
                      placeholder="VD: Kỳ lương tháng 12/2026"
                      value={newPeriodName}
                      onChange={(e) => {
                        setPeriodNameCustom(true);
                        setNewPeriodName(e.target.value);
                      }}
                    />
                  </label>

                  <label className="field full">
                    <span>Số ngày công chuẩn (StandardWorkDays) <i className="req">*</i></span>
                    <input
                      type="number"
                      step="0.5"
                      min="1"
                      max="31"
                      className="inp num"
                      required
                      value={newPeriodStdDays}
                      onChange={(e) => {
                        setStdDaysCustom(true);
                        const val = parseFloat(e.target.value);
                        setNewPeriodStdDays(Number.isNaN(val) ? '' : val);
                      }}
                    />
                    {createPeriodValidation.targetYm && (
                      <small style={{ color: '#64748b' }}>
                        Tháng {String(createPeriodValidation.targetYm.month).padStart(2, '0')}/
                        {createPeriodValidation.targetYm.year} có{' '}
                        <b>
                          {calcStandardWorkDaysInMonth(
                            createPeriodValidation.targetYm.year,
                            createPeriodValidation.targetYm.month
                          )}{' '}
                          ngày làm việc
                        </b>{' '}
                        (tổng số ngày trong tháng trừ Chủ nhật).
                      </small>
                    )}
                  </label>
                </div>
              </div>
              <div className="modal-f">
                <button type="button" className="btn" onClick={() => setCreatePeriodOpen(false)} disabled={creatingPeriod}>
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  className="btn pri"
                  disabled={creatingPeriod || Boolean(createPeriodValidation.duplicateCodePeriod)}
                >
                  {creatingPeriod
                    ? 'Đang tạo...'
                    : createPeriodValidation.sameMonthPeriods.length > 0
                      ? 'Tiếp tục (Kỳ bổ sung)'
                      : 'Tạo kỳ lương'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Xác nhận khi tạo kỳ bổ sung trùng tháng */}
      <ConfirmModal
        isOpen={confirmSameMonthOpen}
        onClose={() => !creatingPeriod && setConfirmSameMonthOpen(false)}
        title="Xác nhận tạo kỳ lương cùng tháng"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            <button
              type="button"
              className="btn"
              onClick={() => setConfirmSameMonthOpen(false)}
              disabled={creatingPeriod}
            >
              Quay lại chỉnh sửa
            </button>
            <button
              type="button"
              className="btn pri"
              onClick={executeCreatePeriod}
              disabled={creatingPeriod}
            >
              {creatingPeriod ? 'Đang tạo...' : 'Xác nhận tạo kỳ mới'}
            </button>
          </div>
        }
      >
        <div style={{ fontSize: '13.5px', lineHeight: 1.6, color: '#334155' }}>
          <p style={{ marginTop: 0 }}>
            Tháng{' '}
            <b>
              {createPeriodValidation.targetYm
                ? `${String(createPeriodValidation.targetYm.month).padStart(2, '0')}/${createPeriodValidation.targetYm.year}`
                : ''}
            </b>{' '}
            hiện đã tồn tại kỳ lương:
          </p>
          <ul style={{ margin: '8px 0 12px', paddingLeft: '20px', color: '#0f172a' }}>
            {createPeriodValidation.sameMonthPeriods.map((p) => (
              <li key={p.PeriodId}>
                <b>[{p.PeriodCode}]</b> {p.PeriodName}
              </li>
            ))}
          </ul>
          <p style={{ marginBottom: 0 }}>
            Bạn có chắc chắn muốn tạo thêm kỳ lương <b>[{newPeriodCode.trim()}] {newPeriodName.trim()}</b>{' '}
            (Công chuẩn: <b>{newPeriodStdDays}</b> ngày)?
          </p>
        </div>
      </ConfirmModal>

      {/* Modal Chỉnh sửa thành phần lương nhân viên */}
      {editModalOpen && editingRow && (
        <div className="modal-wrap" onClick={() => !savingEdit && setEditModalOpen(false)}>
          <div className="modal" style={{ maxWidth: '760px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-h">
              <Edit3 size={18} style={{ color: '#0f766e' }} />
              <h3>
                Chỉnh sửa thành phần lương — [{editingRow.EmployeeCode}] {editingRow.FullName}
              </h3>
              <button
                type="button"
                className="ibtn"
                onClick={() => !savingEdit && setEditModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveEditDetail}>
              <div className="modal-b">
                {editError && (
                  <div className="sc-alert error mb">
                    <AlertCircle size={16} />
                    <span>{editError}</span>
                  </div>
                )}

                <div className="banner" style={{ marginBottom: '14px', justifyContent: 'space-between' }}>
                  <div style={{ fontSize: '12.5px' }}>
                    <b>{editingRow.DepartmentName || 'Chưa phân phòng'}</b> · {editingRow.PositionName || 'Nhân viên'} · Công chuẩn:{' '}
                    <b>{editPreview.standardWorkDays} ngày</b> · NPT: <b>{editingRow.DependentsCount || 0}</b>
                  </div>
                  <button
                    type="button"
                    className="btn sm teal"
                    onClick={handleAutoCalcDeductionsInModal}
                    title="Tự động tính lại BHXH (8%), BHYT (1.5%), BHTN (1%) và Thuế TNCN theo Gross & công hiện tại"
                  >
                    <Calculator size={13} />
                    <span>Tự tính BH &amp; Thuế</span>
                  </button>
                </div>

                <div className="form f3">
                  <div className="fsec">I. Ngày công &amp; Thành phần thu nhập (Gross)</div>

                  <label className="field">
                    <span>Lương cơ bản (BaseSalary)</span>
                    <input
                      type="number"
                      min="0"
                      step="100000"
                      className="inp num"
                      value={editForm.BaseSalary}
                      onChange={(e) => setEditForm((p) => ({ ...p, BaseSalary: parseFloat(e.target.value) || 0 }))}
                    />
                  </label>

                  <label className="field">
                    <span>Ngày công thực tế (ActualWorkDays)</span>
                    <input
                      type="number"
                      min="0"
                      max="31"
                      step="0.5"
                      className="inp num"
                      value={editForm.ActualWorkDays}
                      onChange={(e) => setEditForm((p) => ({ ...p, ActualWorkDays: parseFloat(e.target.value) || 0 }))}
                    />
                  </label>

                  <label className="field">
                    <span>Nghỉ phép có lương (PaidLeaveDays)</span>
                    <input
                      type="number"
                      min="0"
                      max="31"
                      step="0.5"
                      className="inp num"
                      value={editForm.PaidLeaveDays}
                      onChange={(e) => setEditForm((p) => ({ ...p, PaidLeaveDays: parseFloat(e.target.value) || 0 }))}
                    />
                  </label>

                  <label className="field">
                    <span>Nghỉ không lương (UnpaidLeaveDays)</span>
                    <input
                      type="number"
                      min="0"
                      max="31"
                      step="0.5"
                      className="inp num"
                      value={editForm.UnpaidLeaveDays}
                      onChange={(e) => setEditForm((p) => ({ ...p, UnpaidLeaveDays: parseFloat(e.target.value) || 0 }))}
                    />
                  </label>

                  <label className="field">
                    <span>Lương CB thực nhận (ActualBaseSalary)</span>
                    <input
                      type="number"
                      min="0"
                      step="10000"
                      className="inp num"
                      value={autoActualBase ? editPreview.actualBaseSalary : editForm.ActualBaseSalary}
                      disabled={autoActualBase}
                      onChange={(e) => setEditForm((p) => ({ ...p, ActualBaseSalary: parseFloat(e.target.value) || 0 }))}
                    />
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', cursor: 'pointer', color: '#475569' }}>
                      <input
                        type="checkbox"
                        checked={autoActualBase}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          if (!checked) {
                            setEditForm((p) => ({ ...p, ActualBaseSalary: editPreview.actualBaseSalary }));
                          }
                          setAutoActualBase(checked);
                        }}
                      />
                      <span>Tự tính theo công chuẩn</span>
                    </label>
                  </label>

                  <label className="field">
                    <span>Tổng phụ cấp (TotalAllowance)</span>
                    <input
                      type="number"
                      min="0"
                      step="50000"
                      className="inp num"
                      value={editForm.TotalAllowance}
                      onChange={(e) => setEditForm((p) => ({ ...p, TotalAllowance: parseFloat(e.target.value) || 0 }))}
                    />
                  </label>

                  <label className="field">
                    <span>Giờ tăng ca (OvertimeHours)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      className="inp num"
                      value={editForm.OvertimeHours}
                      onChange={(e) => setEditForm((p) => ({ ...p, OvertimeHours: parseFloat(e.target.value) || 0 }))}
                    />
                  </label>

                  <label className="field">
                    <span>Tiền tăng ca (OvertimePay)</span>
                    <input
                      type="number"
                      min="0"
                      step="50000"
                      className="inp num"
                      value={editForm.OvertimePay}
                      onChange={(e) => setEditForm((p) => ({ ...p, OvertimePay: parseFloat(e.target.value) || 0 }))}
                    />
                  </label>

                  <div className="fsec">II. Khấu trừ Bảo hiểm &amp; Thuế TNCN</div>

                  <label className="field">
                    <span>Khấu trừ BHXH (BhxhDeduction)</span>
                    <input
                      type="number"
                      min="0"
                      step="10000"
                      className="inp num"
                      value={editForm.BhxhDeduction}
                      onChange={(e) => setEditForm((p) => ({ ...p, BhxhDeduction: parseFloat(e.target.value) || 0 }))}
                    />
                  </label>

                  <label className="field">
                    <span>Khấu trừ BHYT (BhytDeduction)</span>
                    <input
                      type="number"
                      min="0"
                      step="10000"
                      className="inp num"
                      value={editForm.BhytDeduction}
                      onChange={(e) => setEditForm((p) => ({ ...p, BhytDeduction: parseFloat(e.target.value) || 0 }))}
                    />
                  </label>

                  <label className="field">
                    <span>Khấu trừ BHTN (BhtnDeduction)</span>
                    <input
                      type="number"
                      min="0"
                      step="10000"
                      className="inp num"
                      value={editForm.BhtnDeduction}
                      onChange={(e) => setEditForm((p) => ({ ...p, BhtnDeduction: parseFloat(e.target.value) || 0 }))}
                    />
                  </label>

                  <label className="field">
                    <span>Thuế TNCN (PersonalTaxDeduction)</span>
                    <input
                      type="number"
                      min="0"
                      step="10000"
                      className="inp num"
                      value={editForm.PersonalTaxDeduction}
                      onChange={(e) => setEditForm((p) => ({ ...p, PersonalTaxDeduction: parseFloat(e.target.value) || 0 }))}
                    />
                  </label>
                </div>

                {/* Khung xem trước công thức Gross -> Khấu trừ -> Net theo thời gian thực */}
                <div className="sc-preview-panel">
                  <div className="sc-preview-title">
                    <span>Xem trước công thức tính Gross → Khấu trừ → Net (Thời gian thực)</span>
                    <span className="badge b-p">Kỳ {selectedPeriod?.PeriodCode}</span>
                  </div>

                  <div className="calc-breakdown-row">
                    <span>Lương cơ bản thực nhận ({editForm.ActualWorkDays} công + {editForm.PaidLeaveDays} phép / {editPreview.standardWorkDays} công chuẩn)</span>
                    <b>{formatVND(editPreview.actualBaseSalary)}</b>
                  </div>
                  <div className="calc-breakdown-row">
                    <span>Tổng phụ cấp + Tiền làm thêm giờ (OT)</span>
                    <b>+ {formatVND((Number(editForm.TotalAllowance) || 0) + (Number(editForm.OvertimePay) || 0))}</b>
                  </div>
                  <div className="calc-breakdown-row">
                    <span style={{ fontWeight: 700, color: '#1d4ed8' }}>Tổng lương Gross (TotalGrossSalary)</span>
                    <b style={{ color: '#1d4ed8' }}>{formatVND(editPreview.totalGross)}</b>
                  </div>
                  <div className="calc-breakdown-row">
                    <span>Tổng Bảo hiểm (BHXH + BHYT + BHTN)</span>
                    <b style={{ color: '#dc2626' }}>- {formatVND(editPreview.totalInsurance)}</b>
                  </div>
                  <div className="calc-breakdown-row">
                    <span>Khấu trừ Thuế TNCN (PersonalTaxDeduction)</span>
                    <b style={{ color: '#dc2626' }}>- {formatVND(editForm.PersonalTaxDeduction)}</b>
                  </div>
                  <div className="calc-breakdown-row net-highlight">
                    <span>LƯƠNG THỰC LĨNH (NET SALARY)</span>
                    <b>{formatVND(editPreview.netSalary)}</b>
                  </div>
                </div>
              </div>

              <div className="modal-f">
                <button type="button" className="btn" onClick={() => setEditModalOpen(false)} disabled={savingEdit}>
                  Hủy bỏ
                </button>
                <button type="submit" className="btn pri" disabled={savingEdit}>
                  {savingEdit ? 'Đang lưu...' : 'Lưu & Đồng bộ kỳ lương'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Xác nhận khóa / mở khóa kỳ lương */}
      <ConfirmModal
        isOpen={lockModalOpen}
        onClose={() => !locking && setLockModalOpen(false)}
        title={isPeriodLocked ? 'Mở khóa kỳ tính lương' : 'Khóa kỳ tính lương'}
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            <button type="button" className="btn" onClick={() => setLockModalOpen(false)} disabled={locking}>
              Hủy bỏ
            </button>
            <button
              type="button"
              className={`btn ${isPeriodLocked ? 'teal' : 'danger'}`}
              onClick={handleConfirmToggleLock}
              disabled={locking}
            >
              {locking ? 'Đang xử lý...' : isPeriodLocked ? 'Xác nhận Mở khóa' : 'Xác nhận Khóa kỳ lương'}
            </button>
          </div>
        }
      >
        <div style={{ fontSize: '13.5px', lineHeight: 1.6, color: '#334155' }}>
          {isPeriodLocked ? (
            <p>
              Bạn có chắc chắn muốn <b>mở khóa</b> kỳ lương <b>[{selectedPeriod?.PeriodCode}] {selectedPeriod?.PeriodName}</b> để cho phép chỉnh sửa lại thành phần lương?
            </p>
          ) : (
            <p>
              Sau khi <b>khóa kỳ lương [{selectedPeriod?.PeriodCode}] {selectedPeriod?.PeriodName}</b>, toàn bộ dữ liệu trong kỳ sẽ bị khóa không cho chỉnh sửa hoặc tính lại.
            </p>
          )}
        </div>
      </ConfirmModal>
      {/* Modal Xác nhận xóa kỳ lương */}
      <ConfirmModal
        isOpen={deleteModalOpen}
        onClose={() => !deletingPeriod && setDeleteModalOpen(false)}
        title="Xác nhận xóa kỳ tính lương"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            <button type="button" className="btn" onClick={() => setDeleteModalOpen(false)} disabled={deletingPeriod}>
              Hủy bỏ
            </button>
            <button
              type="button"
              className="btn danger"
              onClick={handleConfirmDeletePeriod}
              disabled={deletingPeriod}
            >
              <Trash2 size={14} />
              <span>{deletingPeriod ? 'Đang xóa...' : 'Xác nhận xóa kỳ lương'}</span>
            </button>
          </div>
        }
      >
        <div style={{ fontSize: '13.5px', lineHeight: 1.6, color: '#334155' }}>
          <div className="sc-alert error mb">
            <AlertTriangle size={17} style={{ flexShrink: 0 }} />
            <span>Hành động này không thể hoàn tác!</span>
          </div>
          <p style={{ marginTop: 0 }}>
            Bạn có chắc chắn muốn xóa kỳ lương{' '}
            <b>
              [{selectedPeriod?.PeriodCode}] {selectedPeriod?.PeriodName}
            </b>{' '}
            không?
          </p>
          <p style={{ marginBottom: 0 }}>
            Toàn bộ <b>{selectedPeriod?.EmployeeCount ?? details.length}</b> dòng chi tiết thành phần lương của nhân viên thuộc kỳ này trong bảng <code>tblPayrollDetail</code> sẽ bị xóa vĩnh viễn.
          </p>
        </div>
      </ConfirmModal>
    </div>
  );
}
