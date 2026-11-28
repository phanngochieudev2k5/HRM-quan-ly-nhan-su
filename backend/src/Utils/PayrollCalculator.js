/**
 * Hằng số & công thức chuẩn hóa tính lương Gross -> BHXH/BHYT/BHTN -> Thuế TNCN -> Net (2026)
 */

export const PAYROLL_CONSTANTS = {
  STANDARD_HOURS_PER_DAY: 8,
  DEFAULT_LUNCH_ALLOWANCE: 730000,
  BASE_INSURANCE_CAP: 20 * 2530000, // Trần BHXH/BHYT (20 lần lương cơ sở 2.53tr)
  UNEMPLOYMENT_INSURANCE_CAP: 20 * 5310000, // Trần BHTN (20 lần lương tối thiểu vùng 5.31tr)
  BHXH_EMP_RATE: 0.08,
  BHYT_EMP_RATE: 0.015,
  BHTN_EMP_RATE: 0.01,
  PERSONAL_DEDUCTION: 15500000,
  DEPENDENT_DEDUCTION: 6200000,
  TAX_BRACKETS: [
    { limit: 10000000, rate: 0.05 },
    { limit: 30000000, rate: 0.10 },
    { limit: 60000000, rate: 0.20 },
    { limit: 100000000, rate: 0.30 },
    { limit: Infinity, rate: 0.35 }
  ]
};

/**
 * Tính Thuế TNCN lũy tiến từng phần dựa trên thu nhập tính thuế
 */
export function calculateProgressivePIT(taxableIncome) {
  const income = Math.max(0, Number(taxableIncome) || 0);
  if (income <= 0) return 0;

  let tax = 0;
  let prevLimit = 0;
  for (const bracket of PAYROLL_CONSTANTS.TAX_BRACKETS) {
    if (income <= prevLimit) break;
    tax += (Math.min(income, bracket.limit) - prevLimit) * bracket.rate;
    prevLimit = bracket.limit;
  }
  return Math.round(tax);
}

/**
 * Thử trích xuất { year, month } từ PeriodCode (VD: PR-2026-12, PR-2026-12-BS, 2026-11)
 * hoặc fallback từ PeriodName (VD: "Kỳ lương tháng 12/2026"). Trả về null nếu không phân tích được.
 */
export function tryParseYearMonthFromPeriod(periodCode = '', periodName = '') {
  const codeStr = String(periodCode || '').trim();
  const nameStr = String(periodName || '').trim();

  // 1. Ưu tiên đọc từ PeriodCode theo chuẩn /YYYY[-_]M(M)/ (VD: PR-2026-12, PR-2026-12-BS, 2026-11)
  let match = codeStr.match(/(\d{4})[-_](\d{1,2})/);
  if (match) {
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return { year, month };
    }
  }

  // Hỗ trợ thêm dạng YYYY/MM hoặc YYYYMM (VD: 2026/11, 202611)
  match = codeStr.match(/\b(20\d{2})[/]?(0?[1-9]|1[0-2])\b/);
  if (match) {
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return { year, month };
    }
  }

  // 2. Fallback đọc từ PeriodName (/th[áa]ng\s*(\d{1,2})\s*[\/\-]\s*(\d{4})/i)
  match = nameStr.match(/th[áa]ng\s*(\d{1,2})\s*[\/\-]\s*(\d{4})/i);
  if (match) {
    const month = parseInt(match[1], 10);
    const year = parseInt(match[2], 10);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return { year, month };
    }
  }

  // Fallback thêm dạng MM/YYYY hoặc MM-YYYY trong PeriodName
  match = nameStr.match(/\b(0?[1-9]|1[0-2])\s*[\/\-]\s*(20\d{2})\b/);
  if (match) {
    const month = parseInt(match[1], 10);
    const year = parseInt(match[2], 10);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return { year, month };
    }
  }

  return null;
}

/**
 * Trích xuất (year, month) từ mã kỳ lương hoặc tên kỳ lương (fallback tháng/năm hiện tại nếu không khớp)
 */
export function parseYearMonthFromPeriod(periodCode = '', periodName = '') {
  const parsed = tryParseYearMonthFromPeriod(periodCode, periodName);
  if (parsed) return parsed;
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

/**
 * Tính số ngày làm việc tiêu chuẩn trong tháng (tổng số ngày trong tháng trừ các ngày Chủ nhật)
 */
export function computeStandardWorkDaysInMonth(year, month) {
  const y = Number(year);
  const m = Number(month);
  if (!y || Number.isNaN(y) || !m || Number.isNaN(m) || m < 1 || m > 12) {
    return 26;
  }
  const daysInMonth = new Date(y, m, 0).getDate();
  let workDays = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    if (new Date(y, m - 1, d).getDay() !== 0) {
      workDays += 1;
    }
  }
  return workDays;
}

/**
 * Trả về ngày đầu tháng (startDate) và ngày cuối tháng (endDate) định dạng YYYY-MM-DD
 */
export function getMonthDateRange(year, month) {
  const y = Number(year);
  const m = Number(month);
  const mm = String(m).padStart(2, '0');
  const daysInMonth = new Date(y, m, 0).getDate();
  return {
    startDate: `${y}-${mm}-01`,
    endDate: `${y}-${mm}-${String(daysInMonth).padStart(2, '0')}`,
    daysInMonth
  };
}

/**
 * Gợi ý thông tin kỳ lương tiếp theo dựa trên kỳ mới nhất trong DB hoặc tháng/năm hiện tại
 */
export function suggestNextPeriodInfo(periods = []) {
  let latestTotalMonths = -1;
  let latestParsed = null;

  for (const p of periods || []) {
    const parsed = tryParseYearMonthFromPeriod(p?.PeriodCode, p?.PeriodName);
    if (!parsed) continue;
    const score = parsed.year * 12 + parsed.month;
    if (score > latestTotalMonths) {
      latestTotalMonths = score;
      latestParsed = parsed;
    }
  }

  let targetYear;
  let targetMonth;
  if (latestParsed) {
    targetYear = latestParsed.month === 12 ? latestParsed.year + 1 : latestParsed.year;
    targetMonth = latestParsed.month === 12 ? 1 : latestParsed.month + 1;
  } else {
    const now = new Date();
    targetYear = now.getFullYear();
    targetMonth = now.getMonth() + 1;
  }

  const mm = String(targetMonth).padStart(2, '0');
  return {
    year: targetYear,
    month: targetMonth,
    periodCode: `PR-${targetYear}-${mm}`,
    periodName: `Kỳ lương tháng ${mm}/${targetYear}`,
    standardWorkDays: computeStandardWorkDaysInMonth(targetYear, targetMonth)
  };
}

/**
 * Tính lương cơ bản thực tế theo ngày công (bao gồm ngày nghỉ phép có lương)
 */
export function computeActualBaseSalary({
  baseSalary = 0,
  actualWorkDays = 0,
  paidLeaveDays = 0,
  standardWorkDays = 26
}) {
  const base = Math.max(0, Number(baseSalary) || 0);
  const std = Math.max(1, Number(standardWorkDays) || 26);
  const paidDays = Math.max(0, (Number(actualWorkDays) || 0) + (Number(paidLeaveDays) || 0));

  if (Math.abs(paidDays - std) < 0.001) {
    return Math.round(base);
  }
  return Math.round((base / std) * paidDays);
}

/**
 * Tính đầy đủ các thành phần lương Gross, bảo hiểm NLĐ, thuế TNCN và Net cho 1 nhân viên
 */
export function calculateEmployeeSalaryBreakdown({
  baseSalary = 0,
  insuranceSalary = 0,
  actualWorkDays = 0,
  paidLeaveDays = 0,
  unpaidLeaveDays = 0,
  standardWorkDays = 26,
  totalAllowance = 0,
  nonTaxableAllowance = null,
  overtimeHours = 0,
  overtimePay = 0,
  dependentsCount = 0
}) {
  const base = Math.max(0, Number(baseSalary) || 0);
  const std = Math.max(1, Number(standardWorkDays) || 26);
  const workDays = Math.max(0, Number(actualWorkDays) || 0);
  const paidLeave = Math.max(0, Number(paidLeaveDays) || 0);
  const unpaidLeave = Math.max(0, Number(unpaidLeaveDays) || 0);
  const allowance = Math.max(0, Number(totalAllowance) || 0);
  const otHours = Math.max(0, Number(overtimeHours) || 0);
  const otPay = Math.max(0, Number(overtimePay) || 0);
  const dependents = Math.max(0, parseInt(dependentsCount, 10) || 0);

  const actualBaseSalary = computeActualBaseSalary({
    baseSalary: base,
    actualWorkDays: workDays,
    paidLeaveDays: paidLeave,
    standardWorkDays: std
  });

  const totalGrossSalary = Math.round(actualBaseSalary + allowance + otPay);

  const totalPaidWorkDays = workDays + paidLeave;
  const insSalaryBase = Number(insuranceSalary) > 0 ? Number(insuranceSalary) : base;
  const shouldContributeInsurance = insSalaryBase > 0 && totalPaidWorkDays >= std / 2;

  let bhxhDeduction = 0;
  let bhytDeduction = 0;
  let bhtnDeduction = 0;

  if (shouldContributeInsurance) {
    const bhBase = Math.min(insSalaryBase, PAYROLL_CONSTANTS.BASE_INSURANCE_CAP);
    const bhtnBase = Math.min(insSalaryBase, PAYROLL_CONSTANTS.UNEMPLOYMENT_INSURANCE_CAP);
    bhxhDeduction = Math.round(bhBase * PAYROLL_CONSTANTS.BHXH_EMP_RATE);
    bhytDeduction = Math.round(bhBase * PAYROLL_CONSTANTS.BHYT_EMP_RATE);
    bhtnDeduction = Math.round(bhtnBase * PAYROLL_CONSTANTS.BHTN_EMP_RATE);
  }

  const totalInsurance = bhxhDeduction + bhytDeduction + bhtnDeduction;

  const exemptAllowance =
    nonTaxableAllowance !== null && nonTaxableAllowance !== undefined
      ? Math.min(allowance, Math.max(0, Number(nonTaxableAllowance) || 0))
      : Math.min(allowance, PAYROLL_CONSTANTS.DEFAULT_LUNCH_ALLOWANCE);

  const exemptOvertimePortion = otPay > 0 ? Math.round(otPay / 3) : 0;
  const assessableIncome = Math.max(0, totalGrossSalary - exemptAllowance - exemptOvertimePortion);

  const familyDeduction =
    PAYROLL_CONSTANTS.PERSONAL_DEDUCTION + dependents * PAYROLL_CONSTANTS.DEPENDENT_DEDUCTION;
  const taxableIncome = Math.max(0, assessableIncome - totalInsurance - familyDeduction);
  const personalTaxDeduction = calculateProgressivePIT(taxableIncome);

  const totalDeductions = totalInsurance + personalTaxDeduction;
  const netSalary = Math.round(totalGrossSalary - totalDeductions);

  return {
    actualWorkDays: workDays,
    paidLeaveDays: paidLeave,
    unpaidLeaveDays: unpaidLeave,
    overtimeHours: otHours,
    baseSalary: base,
    actualBaseSalary,
    totalAllowance: allowance,
    overtimePay: otPay,
    totalGrossSalary,
    bhxhDeduction,
    bhytDeduction,
    bhtnDeduction,
    personalTaxDeduction,
    totalInsurance,
    totalDeductions,
    netSalary,
    taxableIncome,
    dependentTaxDeduction: dependents * PAYROLL_CONSTANTS.DEPENDENT_DEDUCTION
  };
}
