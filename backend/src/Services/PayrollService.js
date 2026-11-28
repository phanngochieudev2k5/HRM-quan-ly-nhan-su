import { connectDb } from '../Config/DbConfig.js';
import { PayrollModel } from '../Models/PayrollModel.js';
import {
  PAYROLL_CONSTANTS,
  calculateEmployeeSalaryBreakdown,
  computeActualBaseSalary,
  computeStandardWorkDaysInMonth,
  getMonthDateRange,
  tryParseYearMonthFromPeriod
} from '../Utils/PayrollCalculator.js';

const createHttpError = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

function resolvePeriodYearMonth(period) {
  const parsed = tryParseYearMonthFromPeriod(period?.PeriodCode, period?.PeriodName);
  if (parsed) return parsed;

  const colYear = Number(period?.Year);
  const colMonth = Number(period?.Month);
  if (colYear >= 1900 && colYear <= 2100 && colMonth >= 1 && colMonth <= 12) {
    return { year: colYear, month: colMonth };
  }

  if (period?.StartDate) {
    const startMatch = String(period.StartDate).match(/(\d{4})[-/](\d{1,2})/);
    if (startMatch) {
      const y = parseInt(startMatch[1], 10);
      const m = parseInt(startMatch[2], 10);
      if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12) {
        return { year: y, month: m };
      }
    }
  }

  return null;
}

function countOverlappingLeaveDays(leave, monthStart, monthEnd) {
  if (leave.StartDate >= monthStart && leave.EndDate <= monthEnd && Number(leave.TotalDays) > 0) {
    return Number(leave.TotalDays);
  }

  const start = leave.StartDate > monthStart ? leave.StartDate : monthStart;
  const end = leave.EndDate < monthEnd ? leave.EndDate : monthEnd;
  if (start > end) return 0;

  if (leave.StartDate === leave.EndDate && Number(leave.TotalDays) === 0.5) {
    return 0.5;
  }

  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  const diff = Math.round((e.getTime() - s.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  const maxDays = Number(leave.TotalDays) > 0 ? Math.min(diff, Number(leave.TotalDays)) : diff;
  return Math.max(0, maxDays);
}

function getOvertimeMultiplier(rateType = '') {
  const normalized = String(rateType).toLowerCase();
  if (normalized.includes('300') || normalized.includes('lễ') || normalized.includes('tết')) {
    return 3.0;
  }
  if (normalized.includes('200') || normalized.includes('cuối tuần') || normalized.includes('nghỉ')) {
    return 2.0;
  }
  return 1.5;
}

export class PayrollService {
  /**
   * Lấy danh sách kỳ lương (tblPayrollPeriod)
   */
  static async getPeriods() {
    return await PayrollModel.getPeriodsList(false);
  }

  /**
   * Tạo kỳ tính lương mới
   */
  static async createPeriod({ PeriodCode, PeriodName, StandardWorkDays, periodCode, periodName, standardWorkDays }) {
    const code = String(PeriodCode || periodCode || '').trim();
    let name = String(PeriodName || periodName || '').trim();
    const stdRaw = StandardWorkDays !== undefined ? StandardWorkDays : standardWorkDays;

    if (!code) {
      throw createHttpError('Vui lòng nhập Mã kỳ lương (PeriodCode, VD: PR-2026-12)!', 400);
    }

    const parsed = tryParseYearMonthFromPeriod(code, name);
    if (!name && parsed) {
      name = `Kỳ lương tháng ${String(parsed.month).padStart(2, '0')}/${parsed.year}`;
    }
    if (!name) {
      throw createHttpError('Vui lòng nhập Tên kỳ lương (PeriodName, VD: Kỳ lương tháng 12/2026)!', 400);
    }

    const stdDays =
      stdRaw !== undefined && stdRaw !== null && stdRaw !== ''
        ? Number(stdRaw)
        : parsed
          ? computeStandardWorkDaysInMonth(parsed.year, parsed.month)
          : 26;

    if (Number.isNaN(stdDays) || stdDays <= 0 || stdDays > 31) {
      throw createHttpError('Số ngày công chuẩn (StandardWorkDays) phải nằm trong khoảng từ 1 đến 31!', 400);
    }

    try {
      return await PayrollModel.createPeriod({
        periodCode: code,
        periodName: name,
        standardWorkDays: stdDays
      });
    } catch (err) {
      if (err.message && err.message.includes('đã tồn tại')) {
        throw createHttpError(err.message, 409);
      }
      throw err;
    }
  }

  /**
   * Lấy chi tiết thành phần lương theo kỳ (hỗ trợ lọc phòng ban & tìm kiếm nhân viên)
   */
  static async getPayrollDetails({ periodId, departmentId = 'ALL', search = '' }) {
    const pId = parseInt(periodId, 10);
    if (!pId || Number.isNaN(pId)) {
      throw createHttpError('Vui lòng chọn kỳ tính lương hợp lệ (periodId)!', 400);
    }

    const period = await PayrollModel.getPeriodById(pId);
    if (!period) {
      throw createHttpError('Không tìm thấy kỳ lương được yêu cầu!', 404);
    }

    const resolvedYm = resolvePeriodYearMonth(period);
    if (resolvedYm) {
      const range = getMonthDateRange(resolvedYm.year, resolvedYm.month);
      period.ResolvedYear = resolvedYm.year;
      period.ResolvedMonth = resolvedYm.month;
      period.StartDate = period.StartDate || range.startDate;
      period.EndDate = period.EndDate || range.endDate;
    }

    const details = await PayrollModel.getDetailsByPeriod({
      periodId: pId,
      departmentId,
      search
    });

    const summary = details.reduce(
      (acc, row) => {
        acc.employeeCount += 1;
        acc.totalGrossPay += Number(row.TotalGrossSalary) || 0;
        acc.totalBhxh += Number(row.BhxhDeduction) || 0;
        acc.totalBhyt += Number(row.BhytDeduction) || 0;
        acc.totalBhtn += Number(row.BhtnDeduction) || 0;
        acc.totalInsurance += Number(row.TotalInsurance) || 0;
        acc.totalTax += Number(row.PersonalTaxDeduction) || 0;
        acc.totalDeductions += Number(row.TotalDeductions) || 0;
        acc.totalNetPay += Number(row.NetSalary) || 0;
        return acc;
      },
      {
        employeeCount: 0,
        totalGrossPay: 0,
        totalBhxh: 0,
        totalBhyt: 0,
        totalBhtn: 0,
        totalInsurance: 0,
        totalTax: 0,
        totalDeductions: 0,
        totalNetPay: 0
      }
    );

    return {
      period,
      details,
      summary
    };
  }

  /**
   * Tính toán lại toàn bộ thành phần lương cho kỳ (theo hợp đồng, chấm công, phép, OT, phụ cấp, BHXH & Thuế TNCN)
   * Trích xuất tháng từ PeriodCode/PeriodName để lấy dữ liệu đúng tháng [startDate, endDate].
   * Không tự gán fallback công chuẩn 26/26 khi tháng chưa có dữ liệu chấm công (giữ ActualWorkDays = 0).
   */
  static async calculatePeriodPayroll(periodId) {
    const pId = parseInt(periodId, 10);
    if (!pId || Number.isNaN(pId)) {
      throw createHttpError('Mã kỳ lương (periodId) không hợp lệ!', 400);
    }

    const period = await PayrollModel.getPeriodById(pId);
    if (!period) {
      throw createHttpError('Không tìm thấy kỳ tính lương!', 404);
    }
    if (period.IsLocked) {
      throw createHttpError(`Kỳ lương "${period.PeriodName}" đã bị khóa sổ! Vui lòng mở khóa trước khi tính lại.`, 400);
    }

    const resolvedYm = resolvePeriodYearMonth(period);
    if (!resolvedYm) {
      throw createHttpError(
        `Không thể xác định Tháng/Năm từ Mã kỳ "${period.PeriodCode}" hoặc Tên kỳ "${period.PeriodName}". Vui lòng đặt mã dạng PR-YYYY-MM hoặc tên dạng "Kỳ lương tháng MM/YYYY".`,
        400
      );
    }

    const { year, month } = resolvedYm;
    const standardWorkDays = Number(period.StandardWorkDays) || computeStandardWorkDaysInMonth(year, month);

    const pool = await connectDb();
    const [existingAllowanceMap, defaultAllowances, sources] = await Promise.all([
      PayrollModel.getExistingAllowanceMap(pId),
      PayrollModel.getDefaultAllowanceConfig(pool),
      PayrollModel.getCalculationSources(pool, { year, month })
    ]);

    const { monthStart, monthEnd, employees, attendanceRows, leaveRows, overtimeRows } = sources;

    // Gom nhóm chấm công theo nhân viên trong khoảng [monthStart, monthEnd]
    const attByEmp = new Map();
    for (const r of attendanceRows) {
      const code = String(r.AttendanceCode || '').trim().toUpperCase();
      if (!attByEmp.has(r.EmployeeId)) {
        attByEmp.set(r.EmployeeId, {
          workedCredits: 0,
          paidLeaveCredits: 0,
          unpaidLeaveDays: 0,
          attendanceOtHours: 0
        });
      }
      const stat = attByEmp.get(r.EmployeeId);

      if (code === 'LEAVE_PAID' || code === 'P' || code === 'L') {
        stat.paidLeaveCredits += Number(r.WorkCredit) > 0 ? Number(r.WorkCredit) : 1;
      } else if (code === 'LEAVE_UNP' || code === 'KP' || code === 'O') {
        stat.unpaidLeaveDays += 1;
      } else {
        stat.workedCredits += Number(r.WorkCredit) || 0;
        stat.attendanceOtHours += Number(r.OvertimeHours) || 0;
      }
    }

    // Gom nhóm nghỉ phép đã duyệt theo nhân viên
    const leaveByEmp = new Map();
    for (const lr of leaveRows) {
      const days = countOverlappingLeaveDays(lr, monthStart, monthEnd);
      if (days <= 0) continue;
      if (!leaveByEmp.has(lr.EmployeeId)) {
        leaveByEmp.set(lr.EmployeeId, { paid: 0, unpaid: 0 });
      }
      const lStat = leaveByEmp.get(lr.EmployeeId);
      if (lr.IsPaid) lStat.paid += days;
      else lStat.unpaid += days;
    }

    // Gom nhóm tăng ca đã duyệt theo nhân viên
    const otByEmp = new Map();
    for (const ot of overtimeRows) {
      if (!otByEmp.has(ot.EmployeeId)) {
        otByEmp.set(ot.EmployeeId, []);
      }
      otByEmp.get(ot.EmployeeId).push(ot);
    }

    const detailRows = employees.map((emp) => {
      const baseSalary =
        Number(emp.ContractAgreedSalary) > 0
          ? Number(emp.ContractAgreedSalary)
          : Number(emp.EmployeeBaseSalary) > 0
          ? Number(emp.EmployeeBaseSalary)
          : Number(emp.PositionBaseSalaryMin) || 0;

      const attStat = attByEmp.get(emp.EmployeeId);
      const leaveStat = leaveByEmp.get(emp.EmployeeId);
      const otRequests = otByEmp.get(emp.EmployeeId) || [];

      const paidLeaveDays = leaveStat ? leaveStat.paid : attStat ? attStat.paidLeaveCredits : 0;
      const unpaidLeaveDays = leaveStat ? leaveStat.unpaid : attStat ? attStat.unpaidLeaveDays : 0;

      // Không fallback công chuẩn khi chưa có chấm công trong tháng -> giữ nguyên 0 công
      const actualWorkDays = attStat ? Math.round(attStat.workedCredits * 10) / 10 : 0;

      const hourlyRate = baseSalary > 0 ? baseSalary / standardWorkDays / PAYROLL_CONSTANTS.STANDARD_HOURS_PER_DAY : 0;
      let overtimeHours = 0;
      let overtimePay = 0;

      if (otRequests.length > 0) {
        for (const req of otRequests) {
          const h = Number(req.TotalHours) || 0;
          const mult = getOvertimeMultiplier(req.OvertimeRateType);
          overtimeHours += h;
          overtimePay += Math.round(hourlyRate * h * mult);
        }
      } else if (attStat && attStat.attendanceOtHours > 0) {
        overtimeHours = attStat.attendanceOtHours;
        overtimePay = Math.round(hourlyRate * overtimeHours * 1.5);
      }
      overtimeHours = Math.round(overtimeHours * 100) / 100;

      const totalAllowance = existingAllowanceMap.has(emp.EmployeeId)
        ? existingAllowanceMap.get(emp.EmployeeId)
        : baseSalary > 0 && actualWorkDays + paidLeaveDays > 0
        ? defaultAllowances.totalDefaultAllowance
        : 0;

      const breakdown = calculateEmployeeSalaryBreakdown({
        baseSalary,
        insuranceSalary: emp.InsuranceSalary,
        actualWorkDays,
        paidLeaveDays,
        unpaidLeaveDays,
        standardWorkDays,
        totalAllowance,
        nonTaxableAllowance: defaultAllowances.nonTaxableAllowance,
        overtimeHours,
        overtimePay,
        dependentsCount: emp.DependentsCount
      });

      return {
        EmployeeId: emp.EmployeeId,
        ActualWorkDays: breakdown.actualWorkDays,
        PaidLeaveDays: breakdown.paidLeaveDays,
        UnpaidLeaveDays: breakdown.unpaidLeaveDays,
        OvertimeHours: breakdown.overtimeHours,
        BaseSalary: breakdown.baseSalary,
        ActualBaseSalary: breakdown.actualBaseSalary,
        TotalAllowance: breakdown.totalAllowance,
        OvertimePay: breakdown.overtimePay,
        TotalGrossSalary: breakdown.totalGrossSalary,
        BhxhDeduction: breakdown.bhxhDeduction,
        BhytDeduction: breakdown.bhytDeduction,
        BhtnDeduction: breakdown.bhtnDeduction,
        PersonalTaxDeduction: breakdown.personalTaxDeduction,
        NetSalary: breakdown.netSalary,
        TaxableIncome: breakdown.taxableIncome,
        DependentTaxDeduction: breakdown.dependentTaxDeduction
      };
    });

    const saved = await PayrollModel.saveCalculatedDetails({
      periodId: pId,
      detailRows
    });

    if (saved?.period) {
      saved.period.ResolvedYear = year;
      saved.period.ResolvedMonth = month;
      saved.period.StartDate = saved.period.StartDate || monthStart;
      saved.period.EndDate = saved.period.EndDate || monthEnd;
    }

    return {
      ...saved,
      calculatedCount: detailRows.length,
      periodStartDate: monthStart,
      periodEndDate: monthEnd,
      sourceMonth: month,
      sourceYear: year
    };
  }

  /**
   * Cập nhật thủ công thành phần lương 1 nhân viên & đồng bộ tổng kỳ (Transaction)
   */
  static async updatePayrollDetail(detailId, payload = {}) {
    const dId = parseInt(detailId, 10);
    if (!dId || Number.isNaN(dId)) {
      throw createHttpError('Mã chi tiết bảng lương (detailId) không hợp lệ!', 400);
    }

    const existing = await PayrollModel.getDetailById(dId);
    if (!existing) {
      throw createHttpError('Không tìm thấy chi tiết thành phần lương cần cập nhật!', 404);
    }
    if (existing.IsLocked) {
      throw createHttpError(`Kỳ lương "${existing.PeriodName}" đã bị khóa sổ, không thể chỉnh sửa!`, 400);
    }

    const numVal = (val, fallback) => {
      if (val === undefined || val === null || val === '') return Number(fallback) || 0;
      const parsed = Number(val);
      if (Number.isNaN(parsed) || parsed < 0) {
        throw createHttpError('Các giá trị số tiền và ngày công không được âm hoặc sai định dạng!', 400);
      }
      return parsed;
    };

    const baseSalary = numVal(payload.BaseSalary ?? payload.baseSalary, existing.BaseSalary);
    const actualWorkDays = numVal(payload.ActualWorkDays ?? payload.actualWorkDays, existing.ActualWorkDays);
    const paidLeaveDays = numVal(payload.PaidLeaveDays ?? payload.paidLeaveDays, existing.PaidLeaveDays);
    const unpaidLeaveDays = numVal(payload.UnpaidLeaveDays ?? payload.unpaidLeaveDays, existing.UnpaidLeaveDays);
    const overtimeHours = numVal(payload.OvertimeHours ?? payload.overtimeHours, existing.OvertimeHours);
    const totalAllowance = numVal(payload.TotalAllowance ?? payload.totalAllowance, existing.TotalAllowance);
    const overtimePay = numVal(payload.OvertimePay ?? payload.overtimePay, existing.OvertimePay);
    const bhxhDeduction = numVal(payload.BhxhDeduction ?? payload.bhxhDeduction, existing.BhxhDeduction);
    const bhytDeduction = numVal(payload.BhytDeduction ?? payload.bhytDeduction, existing.BhytDeduction);
    const bhtnDeduction = numVal(payload.BhtnDeduction ?? payload.bhtnDeduction, existing.BhtnDeduction);
    const personalTaxDeduction = numVal(payload.PersonalTaxDeduction ?? payload.personalTaxDeduction, existing.PersonalTaxDeduction);

    const standardWorkDays = Number(existing.StandardWorkDays) || 26;

    const actualBaseSalary =
      payload.ActualBaseSalary !== undefined || payload.actualBaseSalary !== undefined
        ? Math.round(numVal(payload.ActualBaseSalary ?? payload.actualBaseSalary, existing.ActualBaseSalary))
        : computeActualBaseSalary({
            baseSalary,
            actualWorkDays,
            paidLeaveDays,
            standardWorkDays
          });

    const totalGrossSalary = Math.round(actualBaseSalary + totalAllowance + overtimePay);
    const totalDeductions = bhxhDeduction + bhytDeduction + bhtnDeduction + personalTaxDeduction;
    const netSalary = Math.round(totalGrossSalary - totalDeductions);

    return await PayrollModel.updateDetailAndSyncPeriod(dId, {
      ActualWorkDays: actualWorkDays,
      PaidLeaveDays: paidLeaveDays,
      UnpaidLeaveDays: unpaidLeaveDays,
      OvertimeHours: overtimeHours,
      BaseSalary: baseSalary,
      ActualBaseSalary: actualBaseSalary,
      TotalAllowance: totalAllowance,
      OvertimePay: overtimePay,
      TotalGrossSalary: totalGrossSalary,
      BhxhDeduction: bhxhDeduction,
      BhytDeduction: bhytDeduction,
      BhtnDeduction: bhtnDeduction,
      PersonalTaxDeduction: personalTaxDeduction,
      NetSalary: netSalary
    });
  }

  /**
   * Khóa / Mở khóa kỳ lương
   */
  static async togglePeriodLock(periodId, { isLocked, userId }) {
    const pId = parseInt(periodId, 10);
    if (!pId || Number.isNaN(pId)) {
      throw createHttpError('Mã kỳ lương (periodId) không hợp lệ!', 400);
    }
    return await PayrollModel.setPeriodLockStatusById(pId, isLocked, userId);
  }

  /**
   * Xóa kỳ tính lương (chỉ cho phép khi kỳ đang mở khóa, xóa kèm chi tiết lương trong Transaction)
   */
  static async deletePeriod(periodId) {
    const pId = parseInt(periodId, 10);
    if (!pId || Number.isNaN(pId)) {
      throw createHttpError('Mã kỳ lương (periodId) không hợp lệ!', 400);
    }
    return await PayrollModel.deletePeriodById(pId);
  }

  /**
   * Lấy danh sách phòng ban phục vụ bộ lọc
   */
  static async getDepartments() {
    return await PayrollModel.getDepartments();
  }
}
