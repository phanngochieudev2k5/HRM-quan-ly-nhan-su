import { connectDb, sql } from '../Config/DbConfig.js';
import { getMonthDateRange, parseYearMonthFromPeriod } from '../Utils/PayrollCalculator.js';

async function inspectTableColumns(executor, tableName) {
  const req = new sql.Request(executor);
  req.input('tableName', sql.NVarChar(128), tableName);
  const res = await req.query(`
    SELECT 
      COLUMN_NAME AS columnName,
      IS_NULLABLE AS isNullable,
      CHARACTER_MAXIMUM_LENGTH AS charMaxLength,
      COLUMNPROPERTY(OBJECT_ID(N'dbo.' + @tableName), COLUMN_NAME, 'IsComputed') AS isComputed,
      COLUMNPROPERTY(OBJECT_ID(N'dbo.' + @tableName), COLUMN_NAME, 'IsIdentity') AS isIdentity
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_NAME = @tableName
  `);
  const cols = {};
  for (const row of res.recordset || []) {
    cols[row.columnName.toLowerCase()] = {
      name: row.columnName,
      isNullable: row.isNullable === 'YES',
      charMaxLength: row.charMaxLength,
      isComputed: Number(row.isComputed) === 1,
      isIdentity: Number(row.isIdentity) === 1
    };
  }
  return cols;
}

const DEFAULT_CONFIG = {
  congChuan: 26,
  gioCong: 8,
  luongCoSo: 2530000,
  ltVung: 5310000,
  bhxhNLD: 8,
  bhytNLD: 1.5,
  bhtnNLD: 1,
  bhxhDN: 17.5,
  bhytDN: 3,
  bhtnDN: 1,
  kpcdDN: 2,
  gtBanThan: 15500000,
  gtNPT: 6200000
};

const TAX_BRACKETS = [
  { den: 10000000, ts: 5 },
  { den: 30000000, ts: 10 },
  { den: 60000000, ts: 20 },
  { den: 100000000, ts: 30 },
  { den: Infinity, ts: 35 }
];

function calculateProgressiveTax(taxableIncome) {
  let tax = 0;
  let prevLimit = 0;
  for (const b of TAX_BRACKETS) {
    if (taxableIncome <= prevLimit) break;
    tax += (Math.min(taxableIncome, b.den) - prevLimit) * (b.ts / 100);
    prevLimit = b.den;
  }
  return Math.round(tax);
}

function parseOtMultiplier(rateType) {
  const s = String(rateType || '').toLowerCase();
  if (s.includes('300')) return 3.0;
  if (s.includes('200')) return 2.0;
  return 1.5;
}

async function ensurePayrollAuxTables(pool) {
  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'tblPayrollAdjustment')
    BEGIN
      CREATE TABLE tblPayrollAdjustment (
        AdjustmentId INT IDENTITY(1,1) PRIMARY KEY,
        PeriodCode VARCHAR(10) NOT NULL,
        EmployeeId INT NOT NULL,
        ManualWorkDays DECIMAL(5,2) NULL,
        BonusAmount DECIMAL(18,2) DEFAULT 0,
        AdvanceAmount DECIMAL(18,2) DEFAULT 0,
        OtherDeduction DECIMAL(18,2) DEFAULT 0,
        Note NVARCHAR(500) NULL,
        UpdatedAt DATETIME2 DEFAULT SYSDATETIME(),
        CONSTRAINT UQ_PayrollAdj_Period_Emp UNIQUE (PeriodCode, EmployeeId)
      );
    END

    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'tblPayrollFeedback')
    BEGIN
      CREATE TABLE tblPayrollFeedback (
        FeedbackId INT IDENTITY(1,1) PRIMARY KEY,
        PeriodCode VARCHAR(10) NOT NULL,
        EmployeeId INT NOT NULL,
        UserId INT NULL,
        Content NVARCHAR(1000) NOT NULL,
        Status NVARCHAR(30) DEFAULT N'Chờ xử lý',
        AccountantReply NVARCHAR(1000) NULL,
        HandledByUserId INT NULL,
        HandledAt DATETIME2 NULL,
        CreatedAt DATETIME2 DEFAULT SYSDATETIME()
      );
    END
  `);
}

export class PayrollModel {
  static async getFormulaConfig() {
    const pool = await connectDb();
    await ensurePayrollAuxTables(pool);

    const cfgRes = await pool.request()
      .input('Key', sql.VarChar(50), 'PAYROLL_FORMULA_CONFIG')
      .query('SELECT SettingValue FROM tblSystemSetting WHERE SettingKey = @Key');

    let config = { ...DEFAULT_CONFIG };
    if (cfgRes.recordset.length > 0 && cfgRes.recordset[0].SettingValue) {
      try {
        config = { ...DEFAULT_CONFIG, ...JSON.parse(cfgRes.recordset[0].SettingValue) };
      } catch {
        config = { ...DEFAULT_CONFIG };
      }
    }

    const compRes = await pool.request().query(`
      SELECT ComponentId, ComponentCode, ComponentName, ComponentType, DefaultAmount, PercentageRate, IsTaxable, Description
      FROM tblSalaryComponent
      ORDER BY ComponentId ASC
    `);

    const components = compRes.recordset || [];
    const bhxhComp = components.find(c => c.ComponentCode === 'BHXH_DEDUCTION');
    const bhytComp = components.find(c => c.ComponentCode === 'BHYT_DEDUCTION');
    const bhtnComp = components.find(c => c.ComponentCode === 'BHTN_DEDUCTION');

    if (cfgRes.recordset.length === 0) {
      if (bhxhComp && Number(bhxhComp.PercentageRate) > 0) config.bhxhNLD = Number(bhxhComp.PercentageRate);
      if (bhytComp && Number(bhytComp.PercentageRate) > 0) config.bhytNLD = Number(bhytComp.PercentageRate);
      if (bhtnComp && Number(bhtnComp.PercentageRate) > 0) config.bhtnNLD = Number(bhtnComp.PercentageRate);
    }

    return { config, components };
  }

  static async saveFormulaConfig(newConfig) {
    const pool = await connectDb();
    await ensurePayrollAuxTables(pool);

    const merged = { ...DEFAULT_CONFIG, ...newConfig };
    const jsonStr = JSON.stringify(merged);

    await pool.request()
      .input('Key', sql.VarChar(50), 'PAYROLL_FORMULA_CONFIG')
      .input('Json', sql.NVarChar(sql.MAX), jsonStr)
      .input('Desc', sql.NVarChar(255), 'Cấu hình công thức tính lương tự động')
      .query(`
        IF EXISTS (SELECT 1 FROM tblSystemSetting WHERE SettingKey = @Key)
          UPDATE tblSystemSetting SET SettingValue = @Json, UpdatedAt = SYSDATETIME() WHERE SettingKey = @Key
        ELSE
          INSERT INTO tblSystemSetting (SettingKey, SettingValue, Description) VALUES (@Key, @Json, @Desc)
      `);

    return merged;
  }

  static async getPeriodsList(onlyLocked = false) {
    const pool = await connectDb();
    const cols = await inspectTableColumns(pool, 'tblPayrollPeriod');
    const whereClause = onlyLocked ? 'WHERE ISNULL(p.IsLocked, 0) = 1' : '';
    const extraCols = [
      cols.lockedat ? 'p.LockedAt' : 'NULL AS LockedAt',
      cols.createdat ? 'p.CreatedAt' : 'NULL AS CreatedAt'
    ].join(', ');

    const res = await pool.request().query(`
      SELECT 
        p.PeriodId,
        p.PeriodCode,
        p.PeriodName,
        CAST(ISNULL(p.StandardWorkDays, 26) AS FLOAT) AS StandardWorkDays,
        CAST(ISNULL(p.TotalGrossPay, 0) AS FLOAT) AS TotalGrossPay,
        CAST(ISNULL(p.TotalNetPay, 0) AS FLOAT) AS TotalNetPay,
        CAST(ISNULL(p.IsLocked, 0) AS BIT) AS IsLocked,
        p.LockedByUserId,
        u.FullName AS LockedByName,
        ${extraCols},
        (SELECT COUNT(*) FROM tblPayrollDetail d WHERE d.PeriodId = p.PeriodId) AS EmployeeCount
      FROM tblPayrollPeriod p
      LEFT JOIN tblUser u ON p.LockedByUserId = u.UserId
      ${whereClause}
      ORDER BY p.PeriodId DESC, p.PeriodCode DESC
    `);
    return res.recordset || [];
  }

  static async aggregatePayrollData({ year, month, standardWorkDays }) {
    const pool = await connectDb();
    await ensurePayrollAuxTables(pool);

    const periodCode = `${year}-${String(month).padStart(2, '0')}`;
    const { config: savedConfig, components } = await this.getFormulaConfig();
    const config = {
      ...savedConfig,
      congChuan: Number(standardWorkDays) > 0 ? Number(standardWorkDays) : savedConfig.congChuan
    };

    const periodRes = await pool.request()
      .input('PeriodCode', sql.VarChar(10), periodCode)
      .query('SELECT * FROM tblPayrollPeriod WHERE PeriodCode = @PeriodCode');
    const existingPeriod = periodRes.recordset[0] || null;

    const empRes = await pool.request().query(`
      SELECT 
        e.EmployeeId, e.EmployeeCode, e.FullName, e.DepartmentId, e.PositionId,
        e.BaseSalary, e.InsuranceSalary, e.DependentsCount, e.TaxCode,
        e.BankName, e.BankAccountNumber, e.WorkStatus,
        CONVERT(varchar, e.JoinDate, 23) AS JoinDate,
        d.DepartmentName, p.PositionName,
        c.AgreedSalary AS ContractSalary,
        c.ContractNumber AS ActiveContractNumber,
        c.Status AS ContractStatus
      FROM tblEmployee e
      LEFT JOIN tblDepartment d ON e.DepartmentId = d.DepartmentId
      LEFT JOIN tblPosition p ON e.PositionId = p.PositionId
      OUTER APPLY (
        SELECT TOP 1 AgreedSalary, ContractNumber, Status
        FROM tblContract c2
        WHERE c2.EmployeeId = e.EmployeeId AND c2.Status IN (N'Hiệu lực', N'Sắp hết hạn', N'Đang hiệu lực')
        ORDER BY c2.StartDate DESC, c2.ContractId DESC
      ) c
      WHERE ISNULL(e.WorkStatus, N'Đang làm việc') NOT IN (N'Đã nghỉ việc', N'Thôi việc', N'Đã thôi việc', N'Nghỉ việc')
      ORDER BY e.EmployeeCode ASC
    `);
    const employees = empRes.recordset || [];

    const attRes = await pool.request()
      .input('Year', sql.Int, year)
      .input('Month', sql.Int, month)
      .query(`
        SELECT 
          EmployeeId,
          COUNT(*) AS AttendanceRecords,
          SUM(ISNULL(WorkCredit, 0)) AS TotalWorkCredit,
          SUM(ISNULL(OvertimeHours, 0)) AS AttendanceOtHours
        FROM tblAttendance
        WHERE YEAR(AttendanceDate) = @Year AND MONTH(AttendanceDate) = @Month
        GROUP BY EmployeeId
      `);
    const attMap = {};
    (attRes.recordset || []).forEach(r => {
      attMap[r.EmployeeId] = {
        records: Number(r.AttendanceRecords) || 0,
        workCredit: Number(r.TotalWorkCredit) || 0,
        attOtHours: Number(r.AttendanceOtHours) || 0
      };
    });

    const otRes = await pool.request()
      .input('Year', sql.Int, year)
      .input('Month', sql.Int, month)
      .query(`
        SELECT EmployeeId, TotalHours, OvertimeRateType
        FROM tblOvertimeRequest
        WHERE Status = 'APPROVED'
          AND YEAR(OvertimeDate) = @Year AND MONTH(OvertimeDate) = @Month
      `);
    const otMap = {};
    (otRes.recordset || []).forEach(r => {
      if (!otMap[r.EmployeeId]) {
        otMap[r.EmployeeId] = { totalHours: 0, weightedHours: 0, breakdown: [] };
      }
      const hrs = Number(r.TotalHours) || 0;
      const mult = parseOtMultiplier(r.OvertimeRateType);
      otMap[r.EmployeeId].totalHours += hrs;
      otMap[r.EmployeeId].weightedHours += hrs * mult;
      otMap[r.EmployeeId].breakdown.push({ hours: hrs, rateType: r.OvertimeRateType, multiplier: mult });
    });

    const leaveRes = await pool.request()
      .input('Year', sql.Int, year)
      .input('Month', sql.Int, month)
      .query(`
        SELECT lr.EmployeeId, lr.TotalDays, lt.IsPaid
        FROM tblLeaveRequest lr
        LEFT JOIN tblLeaveType lt ON lr.LeaveTypeId = lt.LeaveTypeId
        WHERE lr.Status = 'APPROVED'
          AND YEAR(lr.StartDate) = @Year AND MONTH(lr.StartDate) = @Month
      `);
    const leaveMap = {};
    (leaveRes.recordset || []).forEach(r => {
      if (!leaveMap[r.EmployeeId]) leaveMap[r.EmployeeId] = { paidDays: 0, unpaidDays: 0 };
      const days = Number(r.TotalDays) || 0;
      if (r.IsPaid === false || r.IsPaid === 0) {
        leaveMap[r.EmployeeId].unpaidDays += days;
      } else {
        leaveMap[r.EmployeeId].paidDays += days;
      }
    });

    const adjRes = await pool.request()
      .input('PeriodCode', sql.VarChar(10), periodCode)
      .query('SELECT * FROM tblPayrollAdjustment WHERE PeriodCode = @PeriodCode');
    const adjMap = {};
    (adjRes.recordset || []).forEach(r => {
      adjMap[r.EmployeeId] = r;
    });

    let lockedDetailMap = {};
    if (existingPeriod && existingPeriod.IsLocked) {
      const detRes = await pool.request()
        .input('PeriodId', sql.Int, existingPeriod.PeriodId)
        .query('SELECT * FROM tblPayrollDetail WHERE PeriodId = @PeriodId');
      (detRes.recordset || []).forEach(d => {
        lockedDetailMap[d.EmployeeId] = d;
      });
    }

    const allowanceComponents = components.filter(
      c => c.ComponentType && c.ComponentType.toLowerCase().includes('phụ cấp')
    );
    const defaultTaxableAllowance = allowanceComponents
      .filter(c => c.IsTaxable)
      .reduce((s, c) => s + (Number(c.DefaultAmount) || 0), 0);
    const defaultNonTaxableAllowance = allowanceComponents
      .filter(c => !c.IsTaxable)
      .reduce((s, c) => s + (Number(c.DefaultAmount) || 0), 0);

    const eligibleEmployees = (existingPeriod && existingPeriod.IsLocked)
      ? employees.filter(e => Boolean(lockedDetailMap[e.EmployeeId]))
      : employees.filter(e => Boolean(e.ActiveContractNumber) || Number(e.BaseSalary) > 0);

    const rows = eligibleEmployees.map(emp => {
      const att = attMap[emp.EmployeeId] || { records: 0, workCredit: 0, attOtHours: 0 };
      const ot = otMap[emp.EmployeeId] || { totalHours: 0, weightedHours: 0, breakdown: [] };
      const lv = leaveMap[emp.EmployeeId] || { paidDays: 0, unpaidDays: 0 };
      const adj = adjMap[emp.EmployeeId] || null;
      const lockedDet = lockedDetailMap[emp.EmployeeId] || null;

      if (existingPeriod && existingPeriod.IsLocked && lockedDet) {
        const gross = Number(lockedDet.TotalGrossSalary) || 0;
        const bhNLD = (Number(lockedDet.BhxhDeduction) || 0) + (Number(lockedDet.BhytDeduction) || 0) + (Number(lockedDet.BhtnDeduction) || 0);
        const insBase = Number(emp.InsuranceSalary || emp.ContractSalary || emp.BaseSalary || 0);
        const capBX = 20 * config.luongCoSo;
        const capBT = 20 * config.ltVung;
        const bx = Math.min(insBase, capBX);
        const bt = Math.min(insBase, capBT);
        const bhDN = Math.round(bx * ((config.bhxhDN + config.bhytDN + config.kpcdDN) / 100) + bt * (config.bhtnDN / 100));

        return {
          EmployeeId: emp.EmployeeId,
          EmployeeCode: emp.EmployeeCode,
          FullName: emp.FullName,
          JoinDate: emp.JoinDate || '',
          DepartmentId: emp.DepartmentId,
          DepartmentName: emp.DepartmentName || 'Chưa phân bổ',
          PositionName: emp.PositionName || 'Nhân viên',
          TaxCode: emp.TaxCode || '',
          BankName: emp.BankName || '',
          BankAccountNumber: emp.BankAccountNumber || '',
          DependentsCount: Number(emp.DependentsCount) || 0,
          BaseSalary: Number(lockedDet.BaseSalary) || 0,
          InsuranceSalary: insBase,
          AttendanceWorkDays: att.workCredit,
          PaidLeaveDays: Number(lockedDet.PaidLeaveDays) || 0,
          UnpaidLeaveDays: Number(lockedDet.UnpaidLeaveDays) || 0,
          ManualWorkDays: adj?.ManualWorkDays !== null && adj?.ManualWorkDays !== undefined ? Number(adj.ManualWorkDays) : null,
          ActualWorkDays: Number(lockedDet.ActualWorkDays) || 0,
          ActualBaseSalary: Number(lockedDet.ActualBaseSalary) || 0,
          TaxableAllowance: defaultTaxableAllowance,
          NonTaxableAllowance: Math.max(0, (Number(lockedDet.TotalAllowance) || 0) - defaultTaxableAllowance),
          TotalAllowance: Number(lockedDet.TotalAllowance) || 0,
          OvertimeHours: Number(lockedDet.OvertimeHours) || 0,
          OvertimePay: Number(lockedDet.OvertimePay) || 0,
          OvertimeBreakdown: ot.breakdown,
          BonusAmount: Number(adj?.BonusAmount) || 0,
          AdvanceAmount: Number(adj?.AdvanceAmount) || 0,
          OtherDeduction: Number(adj?.OtherDeduction) || 0,
          Note: adj?.Note || '',
          TotalGrossSalary: gross,
          BhxhDeduction: Number(lockedDet.BhxhDeduction) || 0,
          BhytDeduction: Number(lockedDet.BhytDeduction) || 0,
          BhtnDeduction: Number(lockedDet.BhtnDeduction) || 0,
          TotalInsuranceNLD: bhNLD,
          PersonalTaxDeduction: Number(lockedDet.PersonalTaxDeduction) || config.gtBanThan,
          DependentTaxDeduction: Number(lockedDet.DependentTaxDeduction) || 0,
          TaxableIncome: Number(lockedDet.TaxableIncome) || 0,
          PersonalIncomeTax: Number(lockedDet.PersonalIncomeTax) || 0,
          NetSalary: Number(lockedDet.NetSalary) || 0,
          EmployerInsurance: bhDN,
          TotalCompanyCost: gross + bhDN,
          PaymentStatus: lockedDet.PaymentStatus || 'Đã chốt',
          IsFromLockedSnapshot: true
        };
      }

      const baseSalary = Number(emp.ContractSalary || emp.BaseSalary || 0);
      const insuranceSalary = Number(emp.InsuranceSalary || baseSalary);
      const computedDays = Math.round((att.workCredit + lv.paidDays) * 100) / 100;
      const actualWorkDays = adj && adj.ManualWorkDays !== null && adj.ManualWorkDays !== undefined
        ? Number(adj.ManualWorkDays)
        : computedDays;

      const luongNgay = baseSalary / config.congChuan;
      const luongGio = luongNgay / config.gioCong;
      const actualBaseSalary = Math.round(luongNgay * actualWorkDays);

      const overtimeHours = Math.round(ot.totalHours * 100) / 100;
      const overtimePay = Math.round(luongGio * ot.weightedHours);

      const bonusAmount = Number(adj?.BonusAmount) || 0;
      const advanceAmount = Number(adj?.AdvanceAmount) || 0;
      const otherDeduction = Number(adj?.OtherDeduction) || 0;

      const totalAllowance = defaultTaxableAllowance + defaultNonTaxableAllowance;
      const totalGrossSalary = actualBaseSalary + totalAllowance + overtimePay + bonusAmount;

      const capBX = 20 * config.luongCoSo;
      const capBT = 20 * config.ltVung;
      const bx = Math.min(insuranceSalary, capBX);
      const bt = Math.min(insuranceSalary, capBT);

      const bhxhDeduction = actualWorkDays > 0 ? Math.round(bx * (config.bhxhNLD / 100)) : 0;
      const bhytDeduction = actualWorkDays > 0 ? Math.round(bx * (config.bhytNLD / 100)) : 0;
      const bhtnDeduction = actualWorkDays > 0 ? Math.round(bt * (config.bhtnNLD / 100)) : 0;
      const totalInsuranceNLD = bhxhDeduction + bhytDeduction + bhtnDeduction;

      const personalTaxDeduction = config.gtBanThan;
      const dependentTaxDeduction = (Number(emp.DependentsCount) || 0) * config.gtNPT;
      const taxableIncome = Math.max(
        0,
        totalGrossSalary - defaultNonTaxableAllowance - overtimePay - totalInsuranceNLD - personalTaxDeduction - dependentTaxDeduction
      );
      const personalIncomeTax = calculateProgressiveTax(taxableIncome);

      const netSalary = Math.max(0, totalGrossSalary - totalInsuranceNLD - personalIncomeTax - advanceAmount - otherDeduction);

      const employerInsurance = actualWorkDays > 0
        ? Math.round(bx * ((config.bhxhDN + config.bhytDN + config.kpcdDN) / 100) + bt * (config.bhtnDN / 100))
        : 0;

      return {
        EmployeeId: emp.EmployeeId,
        EmployeeCode: emp.EmployeeCode,
        FullName: emp.FullName,
        JoinDate: emp.JoinDate || '',
        DepartmentId: emp.DepartmentId,
        DepartmentName: emp.DepartmentName || 'Chưa phân bổ',
        PositionName: emp.PositionName || 'Nhân viên',
        TaxCode: emp.TaxCode || '',
        BankName: emp.BankName || '',
        BankAccountNumber: emp.BankAccountNumber || '',
        DependentsCount: Number(emp.DependentsCount) || 0,
        BaseSalary: baseSalary,
        InsuranceSalary: insuranceSalary,
        AttendanceWorkDays: att.workCredit,
        PaidLeaveDays: lv.paidDays,
        UnpaidLeaveDays: lv.unpaidDays,
        ManualWorkDays: adj && adj.ManualWorkDays !== null && adj.ManualWorkDays !== undefined ? Number(adj.ManualWorkDays) : null,
        ActualWorkDays: actualWorkDays,
        ActualBaseSalary: actualBaseSalary,
        TaxableAllowance: defaultTaxableAllowance,
        NonTaxableAllowance: defaultNonTaxableAllowance,
        TotalAllowance: totalAllowance,
        OvertimeHours: overtimeHours,
        OvertimePay: overtimePay,
        OvertimeBreakdown: ot.breakdown,
        BonusAmount: bonusAmount,
        AdvanceAmount: advanceAmount,
        OtherDeduction: otherDeduction,
        Note: adj?.Note || '',
        TotalGrossSalary: totalGrossSalary,
        BhxhDeduction: bhxhDeduction,
        BhytDeduction: bhytDeduction,
        BhtnDeduction: bhtnDeduction,
        TotalInsuranceNLD: totalInsuranceNLD,
        PersonalTaxDeduction: personalTaxDeduction,
        DependentTaxDeduction: dependentTaxDeduction,
        TaxableIncome: taxableIncome,
        PersonalIncomeTax: personalIncomeTax,
        NetSalary: netSalary,
        EmployerInsurance: employerInsurance,
        TotalCompanyCost: totalGrossSalary + employerInsurance,
        PaymentStatus: existingPeriod ? 'Đã lưu nháp' : 'Dự thảo',
        IsFromLockedSnapshot: false
      };
    });

    const summary = rows.reduce((acc, r) => {
      acc.totalEmployees += 1;
      acc.totalWorkDays += r.ActualWorkDays;
      acc.totalOvertimeHours += r.OvertimeHours;
      acc.totalOvertimePay += r.OvertimePay;
      acc.totalGross += r.TotalGrossSalary;
      acc.totalInsurance += r.TotalInsuranceNLD;
      acc.totalTax += r.PersonalIncomeTax;
      acc.totalNet += r.NetSalary;
      acc.totalCompanyCost += r.TotalCompanyCost;
      return acc;
    }, {
      totalEmployees: 0,
      totalWorkDays: 0,
      totalOvertimeHours: 0,
      totalOvertimePay: 0,
      totalGross: 0,
      totalInsurance: 0,
      totalTax: 0,
      totalNet: 0,
      totalCompanyCost: 0
    });

    return {
      periodCode,
      periodName: `Kỳ lương tháng ${String(month).padStart(2, '0')}/${year}`,
      periodInfo: existingPeriod,
      isLocked: Boolean(existingPeriod?.IsLocked),
      config,
      salaryComponents: components,
      rows,
      summary
    };
  }

  static async saveAdjustment({ periodCode, employeeId, manualWorkDays, bonusAmount, advanceAmount, otherDeduction, note }) {
    const pool = await connectDb();
    await ensurePayrollAuxTables(pool);

    const periodRes = await pool.request()
      .input('PeriodCode', sql.VarChar(10), periodCode)
      .query('SELECT IsLocked FROM tblPayrollPeriod WHERE PeriodCode = @PeriodCode');
    if (periodRes.recordset[0]?.IsLocked) {
      throw new Error(`Kỳ lương ${periodCode} đã được chốt sổ, không thể chỉnh sửa số liệu!`);
    }

    const req = pool.request()
      .input('PeriodCode', sql.VarChar(10), periodCode)
      .input('EmployeeId', sql.Int, employeeId)
      .input('ManualWorkDays', sql.Decimal(5, 2), manualWorkDays !== null && manualWorkDays !== undefined && manualWorkDays !== '' ? Number(manualWorkDays) : null)
      .input('BonusAmount', sql.Decimal(18, 2), Number(bonusAmount) || 0)
      .input('AdvanceAmount', sql.Decimal(18, 2), Number(advanceAmount) || 0)
      .input('OtherDeduction', sql.Decimal(18, 2), Number(otherDeduction) || 0)
      .input('Note', sql.NVarChar(500), note || null);

    await req.query(`
      IF EXISTS (SELECT 1 FROM tblPayrollAdjustment WHERE PeriodCode = @PeriodCode AND EmployeeId = @EmployeeId)
        UPDATE tblPayrollAdjustment
        SET ManualWorkDays = @ManualWorkDays,
            BonusAmount = @BonusAmount,
            AdvanceAmount = @AdvanceAmount,
            OtherDeduction = @OtherDeduction,
            Note = @Note,
            UpdatedAt = SYSDATETIME()
        WHERE PeriodCode = @PeriodCode AND EmployeeId = @EmployeeId
      ELSE
        INSERT INTO tblPayrollAdjustment (PeriodCode, EmployeeId, ManualWorkDays, BonusAmount, AdvanceAmount, OtherDeduction, Note)
        VALUES (@PeriodCode, @EmployeeId, @ManualWorkDays, @BonusAmount, @AdvanceAmount, @OtherDeduction, @Note)
    `);

    return true;
  }

  static async savePayrollToDatabase({ year, month, standardWorkDays, lock = false, userId = null }) {
    const pool = await connectDb();
    const data = await this.aggregatePayrollData({ year, month, standardWorkDays });

    if (data.periodInfo?.IsLocked && !lock) {
      throw new Error(`Kỳ lương ${data.periodCode} đã khóa sổ, vui lòng mở khóa nếu muốn tính lại.`);
    }

    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      let periodId = data.periodInfo?.PeriodId;

      if (!periodId) {
        const insPeriod = await new sql.Request(transaction)
          .input('PeriodCode', sql.VarChar(10), data.periodCode)
          .input('PeriodName', sql.NVarChar(100), data.periodName)
          .input('StandardWorkDays', sql.Int, data.config.congChuan)
          .input('TotalGrossPay', sql.Decimal(18, 2), data.summary.totalGross)
          .input('TotalNetPay', sql.Decimal(18, 2), data.summary.totalNet)
          .input('IsLocked', sql.Bit, lock ? 1 : 0)
          .input('LockedByUserId', sql.Int, lock ? userId : null)
          .query(`
            INSERT INTO tblPayrollPeriod (PeriodCode, PeriodName, StandardWorkDays, TotalGrossPay, TotalNetPay, IsLocked, LockedByUserId, LockedAt)
            OUTPUT INSERTED.PeriodId
            VALUES (@PeriodCode, @PeriodName, @StandardWorkDays, @TotalGrossPay, @TotalNetPay, @IsLocked, @LockedByUserId, ${lock ? 'SYSDATETIME()' : 'NULL'})
          `);
        periodId = insPeriod.recordset[0].PeriodId;
      } else {
        await new sql.Request(transaction)
          .input('PeriodId', sql.Int, periodId)
          .input('StandardWorkDays', sql.Int, data.config.congChuan)
          .input('TotalGrossPay', sql.Decimal(18, 2), data.summary.totalGross)
          .input('TotalNetPay', sql.Decimal(18, 2), data.summary.totalNet)
          .input('IsLocked', sql.Bit, lock ? 1 : 0)
          .input('LockedByUserId', sql.Int, lock ? userId : null)
          .query(`
            UPDATE tblPayrollPeriod
            SET StandardWorkDays = @StandardWorkDays,
                TotalGrossPay = @TotalGrossPay,
                TotalNetPay = @TotalNetPay,
                IsLocked = @IsLocked,
                LockedByUserId = CASE WHEN @IsLocked = 1 THEN @LockedByUserId ELSE NULL END,
                LockedAt = CASE WHEN @IsLocked = 1 THEN SYSDATETIME() ELSE NULL END
            WHERE PeriodId = @PeriodId
          `);
      }

      await new sql.Request(transaction)
        .input('PeriodId', sql.Int, periodId)
        .query('DELETE FROM tblPayrollDetail WHERE PeriodId = @PeriodId');

      const paymentStatus = lock ? 'Đã chốt' : 'Dự thảo';
      for (const r of data.rows) {
        await new sql.Request(transaction)
          .input('PeriodId', sql.Int, periodId)
          .input('EmployeeId', sql.Int, r.EmployeeId)
          .input('ActualWorkDays', sql.Decimal(5, 2), r.ActualWorkDays)
          .input('PaidLeaveDays', sql.Decimal(5, 2), r.PaidLeaveDays)
          .input('UnpaidLeaveDays', sql.Decimal(5, 2), r.UnpaidLeaveDays)
          .input('OvertimeHours', sql.Decimal(6, 2), r.OvertimeHours)
          .input('BaseSalary', sql.Decimal(18, 2), r.BaseSalary)
          .input('ActualBaseSalary', sql.Decimal(18, 2), r.ActualBaseSalary)
          .input('TotalAllowance', sql.Decimal(18, 2), r.TotalAllowance)
          .input('OvertimePay', sql.Decimal(18, 2), r.OvertimePay)
          .input('TotalGrossSalary', sql.Decimal(18, 2), r.TotalGrossSalary)
          .input('BhxhDeduction', sql.Decimal(18, 2), r.BhxhDeduction)
          .input('BhytDeduction', sql.Decimal(18, 2), r.BhytDeduction)
          .input('BhtnDeduction', sql.Decimal(18, 2), r.BhtnDeduction)
          .input('PersonalTaxDeduction', sql.Decimal(18, 2), r.PersonalTaxDeduction)
          .input('DependentTaxDeduction', sql.Decimal(18, 2), r.DependentTaxDeduction)
          .input('TaxableIncome', sql.Decimal(18, 2), r.TaxableIncome)
          .input('PersonalIncomeTax', sql.Decimal(18, 2), r.PersonalIncomeTax)
          .input('NetSalary', sql.Decimal(18, 2), r.NetSalary)
          .input('PaymentStatus', sql.NVarChar(50), paymentStatus)
          .query(`
            INSERT INTO tblPayrollDetail (
              PeriodId, EmployeeId, ActualWorkDays, PaidLeaveDays, UnpaidLeaveDays, OvertimeHours,
              BaseSalary, ActualBaseSalary, TotalAllowance, OvertimePay, TotalGrossSalary,
              BhxhDeduction, BhytDeduction, BhtnDeduction, PersonalTaxDeduction, DependentTaxDeduction,
              TaxableIncome, PersonalIncomeTax, NetSalary, PaymentStatus
            ) VALUES (
              @PeriodId, @EmployeeId, @ActualWorkDays, @PaidLeaveDays, @UnpaidLeaveDays, @OvertimeHours,
              @BaseSalary, @ActualBaseSalary, @TotalAllowance, @OvertimePay, @TotalGrossSalary,
              @BhxhDeduction, @BhytDeduction, @BhtnDeduction, @PersonalTaxDeduction, @DependentTaxDeduction,
              @TaxableIncome, @PersonalIncomeTax, @NetSalary, @PaymentStatus
            )
          `);
      }

      await transaction.commit();
      return await this.aggregatePayrollData({ year, month, standardWorkDays });
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  }

  static async unlockPeriod({ year, month }) {
    const pool = await connectDb();
    const periodCode = `${year}-${String(month).padStart(2, '0')}`;
    await pool.request()
      .input('PeriodCode', sql.VarChar(10), periodCode)
      .query(`
        UPDATE tblPayrollPeriod
        SET IsLocked = 0, LockedByUserId = NULL, LockedAt = NULL
        WHERE PeriodCode = @PeriodCode;

        UPDATE d
        SET d.PaymentStatus = N'Dự thảo'
        FROM tblPayrollDetail d
        JOIN tblPayrollPeriod p ON d.PeriodId = p.PeriodId
        WHERE p.PeriodCode = @PeriodCode;
      `);
    return true;
  }

  static async getEmployeePayslip({ year, month, userId, employeeId, employeeCode, includeDraft = false }) {
    const pool = await connectDb();
    let targetEmpId = employeeId ? Number(employeeId) : null;

    if (!targetEmpId && employeeCode) {
      const codeRes = await pool.request()
        .input('Code', sql.VarChar(50), employeeCode.trim())
        .query('SELECT TOP 1 EmployeeId FROM tblEmployee WHERE LOWER(EmployeeCode) = LOWER(@Code)');
      targetEmpId = codeRes.recordset[0]?.EmployeeId || null;
    }

    if (!targetEmpId && userId) {
      const userRes = await pool.request()
        .input('UserId', sql.Int, Number(userId))
        .query(`
          SELECT TOP 1 e.EmployeeId
          FROM tblUser u
          LEFT JOIN tblEmployee e
            ON e.UserId = u.UserId
            OR (u.Email IS NOT NULL AND LOWER(e.Email) = LOWER(u.Email))
            OR LOWER(e.EmployeeCode) = LOWER(u.Username)
          WHERE u.UserId = @UserId AND e.EmployeeId IS NOT NULL
        `);
      targetEmpId = userRes.recordset[0]?.EmployeeId || null;
    }

    const data = await this.aggregatePayrollData({ year, month });
    const row = targetEmpId ? data.rows.find(r => r.EmployeeId === targetEmpId) : null;

    if (!data.isLocked && !includeDraft) {
      return {
        hasData: false,
        isLocked: false,
        periodCode: data.periodCode,
        periodName: data.periodName,
        config: data.config,
        slip: null
      };
    }

    return {
      hasData: Boolean(row),
      isLocked: data.isLocked,
      periodCode: data.periodCode,
      periodName: data.periodName,
      config: data.config,
      slip: row || null
    };
  }

  static async resolveEmpIdFromUser(pool, { userId, employeeId, employeeCode }) {
    if (employeeId) return Number(employeeId);
    if (employeeCode) {
      const r = await pool.request()
        .input('Code', sql.VarChar(50), employeeCode.trim())
        .query('SELECT TOP 1 EmployeeId FROM tblEmployee WHERE LOWER(EmployeeCode) = LOWER(@Code)');
      if (r.recordset[0]?.EmployeeId) return r.recordset[0].EmployeeId;
    }
    if (userId) {
      const r = await pool.request()
        .input('UserId', sql.Int, Number(userId))
        .query(`
          SELECT TOP 1 e.EmployeeId
          FROM tblUser u
          LEFT JOIN tblEmployee e
            ON e.UserId = u.UserId
            OR (u.Email IS NOT NULL AND LOWER(e.Email) = LOWER(u.Email))
            OR LOWER(e.EmployeeCode) = LOWER(u.Username)
          WHERE u.UserId = @UserId AND e.EmployeeId IS NOT NULL
        `);
      if (r.recordset[0]?.EmployeeId) return r.recordset[0].EmployeeId;
    }
    return null;
  }

  static async createFeedback({ periodCode, userId, employeeId, employeeCode, content }) {
    const pool = await connectDb();
    await ensurePayrollAuxTables(pool);
    const empId = await this.resolveEmpIdFromUser(pool, { userId, employeeId, employeeCode });
    if (!empId) {
      throw new Error('Không tìm thấy hồ sơ nhân viên liên kết với tài khoản này!');
    }

    const res = await pool.request()
      .input('PeriodCode', sql.VarChar(10), periodCode)
      .input('EmployeeId', sql.Int, empId)
      .input('UserId', sql.Int, userId ? Number(userId) : null)
      .input('Content', sql.NVarChar(1000), content.trim())
      .query(`
        INSERT INTO tblPayrollFeedback (PeriodCode, EmployeeId, UserId, Content, Status)
        OUTPUT INSERTED.*
        VALUES (@PeriodCode, @EmployeeId, @UserId, @Content, N'Chờ xử lý')
      `);
    return res.recordset[0];
  }

  static async getMyFeedbacks({ periodCode, userId, employeeId, employeeCode }) {
    const pool = await connectDb();
    await ensurePayrollAuxTables(pool);
    const empId = await this.resolveEmpIdFromUser(pool, { userId, employeeId, employeeCode });
    if (!empId) return [];

    const req = pool.request().input('EmployeeId', sql.Int, empId);
    let where = 'WHERE f.EmployeeId = @EmployeeId';
    if (periodCode) {
      req.input('PeriodCode', sql.VarChar(10), periodCode);
      where += ' AND f.PeriodCode = @PeriodCode';
    }

    const res = await req.query(`
      SELECT f.FeedbackId, f.PeriodCode, f.EmployeeId, f.Content, f.Status, f.AccountantReply,
             CONVERT(varchar, f.CreatedAt, 120) AS CreatedAt,
             CONVERT(varchar, f.HandledAt, 120) AS HandledAt
      FROM tblPayrollFeedback f
      ${where}
      ORDER BY f.FeedbackId DESC
    `);
    return res.recordset || [];
  }

  static async getAllFeedbacks({ periodCode, status } = {}) {
    const pool = await connectDb();
    await ensurePayrollAuxTables(pool);

    const req = pool.request();
    const conds = ['1=1'];
    if (periodCode) {
      req.input('PeriodCode', sql.VarChar(10), periodCode);
      conds.push('f.PeriodCode = @PeriodCode');
    }
    if (status && status !== 'ALL') {
      req.input('Status', sql.NVarChar(30), status);
      conds.push('f.Status = @Status');
    }

    const res = await req.query(`
      SELECT f.FeedbackId, f.PeriodCode, f.EmployeeId, f.Content, f.Status, f.AccountantReply,
             CONVERT(varchar, f.CreatedAt, 120) AS CreatedAt,
             CONVERT(varchar, f.HandledAt, 120) AS HandledAt,
             e.EmployeeCode, e.FullName, d.DepartmentName, p.PositionName
      FROM tblPayrollFeedback f
      JOIN tblEmployee e ON f.EmployeeId = e.EmployeeId
      LEFT JOIN tblDepartment d ON e.DepartmentId = d.DepartmentId
      LEFT JOIN tblPosition p ON e.PositionId = p.PositionId
      WHERE ${conds.join(' AND ')}
      ORDER BY CASE WHEN f.Status = N'Chờ xử lý' THEN 0 ELSE 1 END, f.FeedbackId DESC
    `);
    return res.recordset || [];
  }

  static async resolveFeedback({ feedbackId, status, accountantReply, handledByUserId }) {
    const pool = await connectDb();
    await ensurePayrollAuxTables(pool);
    const finalStatus = status || 'Đã xử lý';

    const res = await pool.request()
      .input('FeedbackId', sql.Int, Number(feedbackId))
      .input('Status', sql.NVarChar(30), finalStatus)
      .input('AccountantReply', sql.NVarChar(1000), accountantReply ? accountantReply.trim() : null)
      .input('HandledByUserId', sql.Int, handledByUserId ? Number(handledByUserId) : null)
      .query(`
        UPDATE tblPayrollFeedback
        SET Status = @Status,
            AccountantReply = @AccountantReply,
            HandledByUserId = @HandledByUserId,
            HandledAt = SYSDATETIME()
        OUTPUT INSERTED.*
        WHERE FeedbackId = @FeedbackId
      `);
    return res.recordset[0] || null;
  }

  static async getPeriodById(periodId, executor = null) {
    const db = executor || (await connectDb());
    const cols = await inspectTableColumns(db, 'tblPayrollPeriod');
    const req = new sql.Request(db);
    req.input('periodId', sql.Int, periodId);
    const extraCols = [
      cols.lockedat ? 'p.LockedAt' : 'NULL AS LockedAt',
      cols.createdat ? 'p.CreatedAt' : 'NULL AS CreatedAt',
      cols.month ? 'p.Month' : 'NULL AS Month',
      cols.year ? 'p.Year' : 'NULL AS Year',
      cols.startdate ? 'CONVERT(varchar(10), p.StartDate, 23) AS StartDate' : 'NULL AS StartDate',
      cols.enddate ? 'CONVERT(varchar(10), p.EndDate, 23) AS EndDate' : 'NULL AS EndDate'
    ].join(', ');

    const res = await req.query(`
      SELECT 
        p.PeriodId,
        p.PeriodCode,
        p.PeriodName,
        CAST(ISNULL(p.StandardWorkDays, 26) AS FLOAT) AS StandardWorkDays,
        CAST(ISNULL(p.TotalGrossPay, 0) AS FLOAT) AS TotalGrossPay,
        CAST(ISNULL(p.TotalNetPay, 0) AS FLOAT) AS TotalNetPay,
        CAST(ISNULL(p.IsLocked, 0) AS BIT) AS IsLocked,
        p.LockedByUserId,
        u.FullName AS LockedByName,
        ${extraCols},
        (SELECT COUNT(*) FROM tblPayrollDetail d WHERE d.PeriodId = p.PeriodId) AS EmployeeCount
      FROM tblPayrollPeriod p
      LEFT JOIN tblUser u ON p.LockedByUserId = u.UserId
      WHERE p.PeriodId = @periodId
    `);
    return res.recordset[0] || null;
  }

  static async createPeriod({ periodCode, periodName, standardWorkDays = 26 }) {
    const pool = await connectDb();
    const cols = await inspectTableColumns(pool, 'tblPayrollPeriod');

    const maxCodeLen = cols.periodcode?.charMaxLength;
    if (maxCodeLen && maxCodeLen > 0 && periodCode.length > maxCodeLen) {
      throw new Error(
        `Mã kỳ lương "${periodCode}" vượt quá giới hạn ${maxCodeLen} ký tự của cột PeriodCode trong SQL Server (VD hợp lệ: PR-2026-12).`
      );
    }

    const dupCheck = await pool.request()
      .input('code', sql.NVarChar(50), periodCode)
      .query('SELECT TOP 1 PeriodId, PeriodCode, PeriodName FROM tblPayrollPeriod WHERE UPPER(LTRIM(RTRIM(PeriodCode))) = UPPER(@code)');

    if (dupCheck.recordset.length > 0) {
      const existing = dupCheck.recordset[0];
      throw new Error(`Mã kỳ lương "${existing.PeriodCode}" (${existing.PeriodName}) đã tồn tại trong hệ thống!`);
    }

    const req = pool.request();
    req.input('PeriodCode', sql.NVarChar(50), periodCode);
    req.input('PeriodName', sql.NVarChar(150), periodName);
    req.input('StandardWorkDays', sql.Decimal(5, 1), standardWorkDays);
    req.input('TotalGrossPay', sql.Decimal(18, 2), 0);
    req.input('TotalNetPay', sql.Decimal(18, 2), 0);
    req.input('IsLocked', sql.Bit, 0);

    const insertCols = ['PeriodCode', 'PeriodName', 'StandardWorkDays', 'TotalGrossPay', 'TotalNetPay', 'IsLocked'];
    const insertVals = ['@PeriodCode', '@PeriodName', '@StandardWorkDays', '@TotalGrossPay', '@TotalNetPay', '@IsLocked'];

    const { year, month } = parseYearMonthFromPeriod(periodCode, periodName);
    const { startDate, endDate } = getMonthDateRange(year, month);

    if (cols.lockedbyuserid && !cols.lockedbyuserid.isComputed) {
      req.input('LockedByUserId', sql.Int, null);
      insertCols.push('LockedByUserId');
      insertVals.push('@LockedByUserId');
    }
    if (cols.month && !cols.month.isComputed) {
      req.input('Month', sql.Int, month);
      insertCols.push(cols.month.name);
      insertVals.push('@Month');
    }
    if (cols.year && !cols.year.isComputed) {
      req.input('Year', sql.Int, year);
      insertCols.push(cols.year.name);
      insertVals.push('@Year');
    }
    if (cols.startdate && !cols.startdate.isComputed) {
      req.input('StartDate', sql.Date, startDate);
      insertCols.push(cols.startdate.name);
      insertVals.push('@StartDate');
    }
    if (cols.enddate && !cols.enddate.isComputed) {
      req.input('EndDate', sql.Date, endDate);
      insertCols.push(cols.enddate.name);
      insertVals.push('@EndDate');
    }

    const res = await req.query(`
      INSERT INTO tblPayrollPeriod (${insertCols.join(', ')})
      OUTPUT INSERTED.PeriodId
      VALUES (${insertVals.join(', ')})
    `);

    const periodId = res.recordset[0]?.PeriodId;
    return await this.getPeriodById(periodId, pool);
  }

  static buildPayrollDetailSelectExpressions(detailCols) {
    // Tương thích cả schema US-27 (PersonalTaxDeduction là Thuế TNCN) lẫn snapshot US-28 (lưu PersonalIncomeTax riêng)
    const taxExpr = detailCols.personalincometax
      ? `CASE
          WHEN pd.${detailCols.personalincometax.name} IS NOT NULL
            AND ISNULL(pd.PersonalTaxDeduction, 0) >= 11000000
            AND pd.NetSalary IS NOT NULL
            AND ABS((ISNULL(pd.TotalGrossSalary, 0) - ISNULL(pd.BhxhDeduction, 0) - ISNULL(pd.BhytDeduction, 0) - ISNULL(pd.BhtnDeduction, 0) - ISNULL(pd.${detailCols.personalincometax.name}, 0)) - ISNULL(pd.NetSalary, 0)) < 10
          THEN ISNULL(pd.${detailCols.personalincometax.name}, 0)
          ELSE ISNULL(pd.PersonalTaxDeduction, 0)
        END`
      : `ISNULL(pd.PersonalTaxDeduction, 0)`;

    const netExpr = `(ISNULL(pd.TotalGrossSalary, 0) - (ISNULL(pd.BhxhDeduction, 0) + ISNULL(pd.BhytDeduction, 0) + ISNULL(pd.BhtnDeduction, 0) + (${taxExpr})))`;

    return { taxExpr, netExpr };
  }

  static async getDetailsByPeriod({ periodId, departmentId = null, search = '' }) {
    const pool = await connectDb();
    const detailCols = await inspectTableColumns(pool, 'tblPayrollDetail');
    const { taxExpr, netExpr } = this.buildPayrollDetailSelectExpressions(detailCols);

    const req = pool.request();
    req.input('periodId', sql.Int, periodId);

    const whereConditions = ['pd.PeriodId = @periodId'];

    if (departmentId && departmentId !== 'ALL' && departmentId !== 'all') {
      const deptInt = parseInt(departmentId, 10);
      if (!Number.isNaN(deptInt) && deptInt > 0) {
        req.input('deptId', sql.Int, deptInt);
        whereConditions.push('e.DepartmentId = @deptId');
      }
    }

    if (search && search.trim()) {
      req.input('search', sql.NVarChar(100), `%${search.trim()}%`);
      whereConditions.push(
        '(e.FullName LIKE @search OR e.EmployeeCode LIKE @search OR d.DepartmentName LIKE @search OR p.PositionName LIKE @search)'
      );
    }

    const res = await req.query(`
      SELECT 
        pd.DetailId,
        pd.PeriodId,
        pd.EmployeeId,
        e.EmployeeCode,
        e.FullName,
        e.DepartmentId,
        d.DepartmentName,
        e.PositionId,
        p.PositionName,
        CAST(ISNULL(p.BaseSalaryMin, 0) AS FLOAT) AS BaseSalaryMin,
        ISNULL(e.DependentsCount, 0) AS DependentsCount,
        e.BankName,
        e.BankAccountNumber,
        e.TaxCode,
        e.InsuranceBookNumber,
        CAST(ISNULL(e.InsuranceSalary, 0) AS FLOAT) AS InsuranceSalary,
        CAST(ISNULL(pd.ActualWorkDays, 0) AS FLOAT) AS ActualWorkDays,
        CAST(ISNULL(pd.PaidLeaveDays, 0) AS FLOAT) AS PaidLeaveDays,
        CAST(ISNULL(pd.UnpaidLeaveDays, 0) AS FLOAT) AS UnpaidLeaveDays,
        CAST(ISNULL(pd.OvertimeHours, 0) AS FLOAT) AS OvertimeHours,
        CAST(ISNULL(pd.BaseSalary, 0) AS FLOAT) AS BaseSalary,
        CAST(ISNULL(pd.ActualBaseSalary, 0) AS FLOAT) AS ActualBaseSalary,
        CAST(ISNULL(pd.TotalAllowance, 0) AS FLOAT) AS TotalAllowance,
        CAST(ISNULL(pd.OvertimePay, 0) AS FLOAT) AS OvertimePay,
        CAST(ISNULL(pd.TotalGrossSalary, 0) AS FLOAT) AS TotalGrossSalary,
        CAST(ISNULL(pd.BhxhDeduction, 0) AS FLOAT) AS BhxhDeduction,
        CAST(ISNULL(pd.BhytDeduction, 0) AS FLOAT) AS BhytDeduction,
        CAST(ISNULL(pd.BhtnDeduction, 0) AS FLOAT) AS BhtnDeduction,
        CAST(${taxExpr} AS FLOAT) AS PersonalTaxDeduction,
        CAST((ISNULL(pd.BhxhDeduction, 0) + ISNULL(pd.BhytDeduction, 0) + ISNULL(pd.BhtnDeduction, 0)) AS FLOAT) AS TotalInsurance,
        CAST((ISNULL(pd.BhxhDeduction, 0) + ISNULL(pd.BhytDeduction, 0) + ISNULL(pd.BhtnDeduction, 0) + (${taxExpr})) AS FLOAT) AS TotalDeductions,
        CAST(${netExpr} AS FLOAT) AS NetSalary,
        pp.PeriodCode,
        pp.PeriodName,
        CAST(ISNULL(pp.StandardWorkDays, 26) AS FLOAT) AS StandardWorkDays,
        CAST(ISNULL(pp.IsLocked, 0) AS BIT) AS IsLocked
      FROM tblPayrollDetail pd
      INNER JOIN tblPayrollPeriod pp ON pd.PeriodId = pp.PeriodId
      INNER JOIN tblEmployee e ON pd.EmployeeId = e.EmployeeId
      LEFT JOIN tblDepartment d ON e.DepartmentId = d.DepartmentId
      LEFT JOIN tblPosition p ON e.PositionId = p.PositionId
      WHERE ${whereConditions.join(' AND ')}
      ORDER BY e.EmployeeCode ASC, pd.DetailId ASC
    `);

    return res.recordset || [];
  }

  static async getDetailById(detailId, executor = null) {
    const db = executor || (await connectDb());
    const detailCols = await inspectTableColumns(db, 'tblPayrollDetail');
    const { taxExpr, netExpr } = this.buildPayrollDetailSelectExpressions(detailCols);

    const req = new sql.Request(db);
    req.input('detailId', sql.Int, detailId);

    const res = await req.query(`
      SELECT 
        pd.DetailId,
        pd.PeriodId,
        pd.EmployeeId,
        e.EmployeeCode,
        e.FullName,
        e.DepartmentId,
        d.DepartmentName,
        e.PositionId,
        p.PositionName,
        CAST(ISNULL(p.BaseSalaryMin, 0) AS FLOAT) AS BaseSalaryMin,
        ISNULL(e.DependentsCount, 0) AS DependentsCount,
        e.BankName,
        e.BankAccountNumber,
        e.TaxCode,
        e.InsuranceBookNumber,
        CAST(ISNULL(e.InsuranceSalary, 0) AS FLOAT) AS InsuranceSalary,
        CAST(ISNULL(pd.ActualWorkDays, 0) AS FLOAT) AS ActualWorkDays,
        CAST(ISNULL(pd.PaidLeaveDays, 0) AS FLOAT) AS PaidLeaveDays,
        CAST(ISNULL(pd.UnpaidLeaveDays, 0) AS FLOAT) AS UnpaidLeaveDays,
        CAST(ISNULL(pd.OvertimeHours, 0) AS FLOAT) AS OvertimeHours,
        CAST(ISNULL(pd.BaseSalary, 0) AS FLOAT) AS BaseSalary,
        CAST(ISNULL(pd.ActualBaseSalary, 0) AS FLOAT) AS ActualBaseSalary,
        CAST(ISNULL(pd.TotalAllowance, 0) AS FLOAT) AS TotalAllowance,
        CAST(ISNULL(pd.OvertimePay, 0) AS FLOAT) AS OvertimePay,
        CAST(ISNULL(pd.TotalGrossSalary, 0) AS FLOAT) AS TotalGrossSalary,
        CAST(ISNULL(pd.BhxhDeduction, 0) AS FLOAT) AS BhxhDeduction,
        CAST(ISNULL(pd.BhytDeduction, 0) AS FLOAT) AS BhytDeduction,
        CAST(ISNULL(pd.BhtnDeduction, 0) AS FLOAT) AS BhtnDeduction,
        CAST(${taxExpr} AS FLOAT) AS PersonalTaxDeduction,
        CAST((ISNULL(pd.BhxhDeduction, 0) + ISNULL(pd.BhytDeduction, 0) + ISNULL(pd.BhtnDeduction, 0)) AS FLOAT) AS TotalInsurance,
        CAST((ISNULL(pd.BhxhDeduction, 0) + ISNULL(pd.BhytDeduction, 0) + ISNULL(pd.BhtnDeduction, 0) + (${taxExpr})) AS FLOAT) AS TotalDeductions,
        CAST(${netExpr} AS FLOAT) AS NetSalary,
        pp.PeriodCode,
        pp.PeriodName,
        CAST(ISNULL(pp.StandardWorkDays, 26) AS FLOAT) AS StandardWorkDays,
        CAST(ISNULL(pp.IsLocked, 0) AS BIT) AS IsLocked
      FROM tblPayrollDetail pd
      INNER JOIN tblPayrollPeriod pp ON pd.PeriodId = pp.PeriodId
      INNER JOIN tblEmployee e ON pd.EmployeeId = e.EmployeeId
      LEFT JOIN tblDepartment d ON e.DepartmentId = d.DepartmentId
      LEFT JOIN tblPosition p ON e.PositionId = p.PositionId
      WHERE pd.DetailId = @detailId
    `);

    return res.recordset[0] || null;
  }

  static async syncPeriodTotals(transaction, periodId) {
    const detailCols = await inspectTableColumns(transaction, 'tblPayrollDetail');
    const { netExpr } = this.buildPayrollDetailSelectExpressions(detailCols);

    const req = new sql.Request(transaction);
    req.input('periodId', sql.Int, periodId);

    const sumRes = await req.query(`
      SELECT 
        COALESCE(SUM(ISNULL(pd.TotalGrossSalary, 0)), 0) AS SumGross,
        COALESCE(SUM(${netExpr}), 0) AS SumNet
      FROM tblPayrollDetail pd
      WHERE pd.PeriodId = @periodId
    `);

    const totalGrossPay = Number(sumRes.recordset[0]?.SumGross) || 0;
    const totalNetPay = Number(sumRes.recordset[0]?.SumNet) || 0;

    const updReq = new sql.Request(transaction);
    updReq.input('periodId', sql.Int, periodId);
    updReq.input('totalGross', sql.Decimal(18, 2), totalGrossPay);
    updReq.input('totalNet', sql.Decimal(18, 2), totalNetPay);

    await updReq.query(`
      UPDATE tblPayrollPeriod
      SET 
        TotalGrossPay = @totalGross,
        TotalNetPay = @totalNet
      WHERE PeriodId = @periodId
    `);

    return { totalGrossPay, totalNetPay };
  }

  static async getDefaultAllowanceConfig(pool) {
    try {
      const compRes = await pool.request().query(`
        SELECT ComponentType, DefaultAmount, IsTaxable
        FROM tblSalaryComponent
      `);
      const allowanceComponents = (compRes.recordset || []).filter(
        (c) => c.ComponentType && c.ComponentType.toLowerCase().includes('phụ cấp')
      );
      if (allowanceComponents.length > 0) {
        const taxableAllowance = allowanceComponents
          .filter((c) => c.IsTaxable)
          .reduce((s, c) => s + (Number(c.DefaultAmount) || 0), 0);
        const nonTaxableAllowance = allowanceComponents
          .filter((c) => !c.IsTaxable)
          .reduce((s, c) => s + (Number(c.DefaultAmount) || 0), 0);
        return {
          totalDefaultAllowance: taxableAllowance + nonTaxableAllowance,
          nonTaxableAllowance
        };
      }
    } catch {
      // Nếu không có bảng tblSalaryComponent, dùng định mức ăn trưa mặc định 730.000đ
    }
    return { totalDefaultAllowance: 730000, nonTaxableAllowance: 730000 };
  }

  static async getCalculationSources(executor, { year, month }) {
    const { startDate: monthStart, endDate: monthEnd } = getMonthDateRange(year, month);

    const empReq = new sql.Request(executor);
    empReq.input('monthStart', sql.Date, monthStart);
    const empRes = await empReq.query(`
      SELECT 
        e.EmployeeId,
        e.EmployeeCode,
        e.FullName,
        e.DepartmentId,
        e.PositionId,
        ISNULL(e.DependentsCount, 0) AS DependentsCount,
        CAST(ISNULL(e.BaseSalary, 0) AS FLOAT) AS EmployeeBaseSalary,
        CAST(ISNULL(e.InsuranceSalary, 0) AS FLOAT) AS InsuranceSalary,
        CAST(ISNULL(p.BaseSalaryMin, 0) AS FLOAT) AS PositionBaseSalaryMin,
        CAST(ISNULL(lc.AgreedSalary, 0) AS FLOAT) AS ContractAgreedSalary
      FROM tblEmployee e
      LEFT JOIN tblPosition p ON e.PositionId = p.PositionId
      OUTER APPLY (
        SELECT TOP 1 c.AgreedSalary
        FROM tblContract c
        WHERE c.EmployeeId = e.EmployeeId
          AND (c.Status IS NULL OR c.Status NOT IN (N'Đã chấm dứt', N'Hết hạn', N'Từ chối', N'Hủy'))
          AND (c.EndDate IS NULL OR c.EndDate >= @monthStart)
        ORDER BY c.StartDate DESC, c.ContractId DESC
      ) lc
      WHERE e.WorkStatus IS NULL OR e.WorkStatus NOT IN (N'Đã nghỉ việc', N'Đã thôi việc', N'Nghỉ việc')
      ORDER BY e.EmployeeId ASC
    `);

    let attendanceRows = [];
    try {
      const attReq = new sql.Request(executor);
      attReq.input('monthStart', sql.Date, monthStart);
      attReq.input('monthEnd', sql.Date, monthEnd);
      const attRes = await attReq.query(`
        SELECT 
          EmployeeId,
          AttendanceCode,
          CAST(ISNULL(WorkCredit, 0) AS FLOAT) AS WorkCredit,
          CAST(ISNULL(OvertimeHours, 0) AS FLOAT) AS OvertimeHours
        FROM tblAttendance
        WHERE AttendanceDate >= @monthStart AND AttendanceDate <= @monthEnd
          AND (AttendanceCode IS NULL OR UPPER(TRIM(AttendanceCode)) <> 'SCHEDULED')
      `);
      attendanceRows = attRes.recordset || [];
    } catch (err) {
      console.warn('[PayrollModel.getCalculationSources] tblAttendance warning:', err.message);
    }

    let leaveRows = [];
    try {
      const leaveReq = new sql.Request(executor);
      leaveReq.input('monthStart', sql.Date, monthStart);
      leaveReq.input('monthEnd', sql.Date, monthEnd);
      const leaveRes = await leaveReq.query(`
        SELECT 
          lr.EmployeeId,
          CONVERT(varchar(10), lr.StartDate, 23) AS StartDate,
          CONVERT(varchar(10), lr.EndDate, 23) AS EndDate,
          CAST(ISNULL(lr.TotalDays, 0) AS FLOAT) AS TotalDays,
          CAST(ISNULL(lt.IsPaid, 0) AS BIT) AS IsPaid
        FROM tblLeaveRequest lr
        INNER JOIN tblLeaveType lt ON lr.LeaveTypeId = lt.LeaveTypeId
        WHERE UPPER(TRIM(lr.Status)) = 'APPROVED'
          AND lr.StartDate <= @monthEnd
          AND lr.EndDate >= @monthStart
      `);
      leaveRows = leaveRes.recordset || [];
    } catch (err) {
      console.warn('[PayrollModel.getCalculationSources] tblLeaveRequest warning:', err.message);
    }

    let overtimeRows = [];
    try {
      const otReq = new sql.Request(executor);
      otReq.input('monthStart', sql.Date, monthStart);
      otReq.input('monthEnd', sql.Date, monthEnd);
      const otRes = await otReq.query(`
        SELECT 
          EmployeeId,
          CAST(ISNULL(TotalHours, 0) AS FLOAT) AS TotalHours,
          OvertimeRateType
        FROM tblOvertimeRequest
        WHERE UPPER(TRIM(Status)) = 'APPROVED'
          AND OvertimeDate >= @monthStart
          AND OvertimeDate <= @monthEnd
      `);
      overtimeRows = otRes.recordset || [];
    } catch (err) {
      console.warn('[PayrollModel.getCalculationSources] tblOvertimeRequest warning:', err.message);
    }

    return {
      monthStart,
      monthEnd,
      employees: empRes.recordset || [],
      attendanceRows,
      leaveRows,
      overtimeRows
    };
  }

  static async getExistingAllowanceMap(periodId) {
    const pool = await connectDb();
    const res = await pool.request()
      .input('periodId', sql.Int, periodId)
      .query(`
        SELECT EmployeeId, CAST(ISNULL(TotalAllowance, 0) AS FLOAT) AS TotalAllowance
        FROM tblPayrollDetail
        WHERE PeriodId = @periodId
      `);
    const map = new Map();
    for (const r of res.recordset || []) {
      map.set(r.EmployeeId, Number(r.TotalAllowance) || 0);
    }
    return map;
  }

  static async saveCalculatedDetails({ periodId, detailRows }) {
    const pool = await connectDb();
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      const detailCols = await inspectTableColumns(transaction, 'tblPayrollDetail');
      const period = await this.getPeriodById(periodId, transaction);
      if (!period) {
        throw new Error('Không tìm thấy kỳ lương cần tính!');
      }
      if (period.IsLocked) {
        throw new Error(`Kỳ lương "${period.PeriodName}" đã bị khóa sổ, không thể tính toán lại!`);
      }

      const existingReq = new sql.Request(transaction);
      existingReq.input('periodId', sql.Int, periodId);
      const existingRes = await existingReq.query(`
        SELECT DetailId, EmployeeId
        FROM tblPayrollDetail
        WHERE PeriodId = @periodId
      `);
      const existingMap = new Map();
      for (const row of existingRes.recordset || []) {
        existingMap.set(row.EmployeeId, row.DetailId);
      }

      for (const row of detailRows) {
        const existingDetailId = existingMap.get(row.EmployeeId);
        const req = new sql.Request(transaction);

        req.input('ActualWorkDays', sql.Decimal(5, 1), row.ActualWorkDays);
        req.input('PaidLeaveDays', sql.Decimal(5, 1), row.PaidLeaveDays);
        req.input('UnpaidLeaveDays', sql.Decimal(5, 1), row.UnpaidLeaveDays);
        req.input('OvertimeHours', sql.Decimal(6, 2), row.OvertimeHours);
        req.input('BaseSalary', sql.Decimal(18, 2), row.BaseSalary);
        req.input('ActualBaseSalary', sql.Decimal(18, 2), row.ActualBaseSalary);
        req.input('TotalAllowance', sql.Decimal(18, 2), row.TotalAllowance);
        req.input('OvertimePay', sql.Decimal(18, 2), row.OvertimePay);
        req.input('TotalGrossSalary', sql.Decimal(18, 2), row.TotalGrossSalary);
        req.input('BhxhDeduction', sql.Decimal(18, 2), row.BhxhDeduction);
        req.input('BhytDeduction', sql.Decimal(18, 2), row.BhytDeduction);
        req.input('BhtnDeduction', sql.Decimal(18, 2), row.BhtnDeduction);
        req.input('PersonalTaxDeduction', sql.Decimal(18, 2), row.PersonalTaxDeduction);

        if (existingDetailId) {
          req.input('DetailId', sql.Int, existingDetailId);
          const setClauses = [
            'ActualWorkDays = @ActualWorkDays',
            'PaidLeaveDays = @PaidLeaveDays',
            'UnpaidLeaveDays = @UnpaidLeaveDays',
            'OvertimeHours = @OvertimeHours',
            'BaseSalary = @BaseSalary',
            'ActualBaseSalary = @ActualBaseSalary',
            'TotalAllowance = @TotalAllowance',
            'OvertimePay = @OvertimePay',
            'TotalGrossSalary = @TotalGrossSalary',
            'BhxhDeduction = @BhxhDeduction',
            'BhytDeduction = @BhytDeduction',
            'BhtnDeduction = @BhtnDeduction',
            'PersonalTaxDeduction = @PersonalTaxDeduction'
          ];

          if (detailCols.personalincometax && !detailCols.personalincometax.isComputed) {
            req.input('PersonalIncomeTax', sql.Decimal(18, 2), row.PersonalTaxDeduction);
            setClauses.push(`${detailCols.personalincometax.name} = @PersonalIncomeTax`);
          }
          if (detailCols.taxableincome && !detailCols.taxableincome.isComputed) {
            req.input('TaxableIncome', sql.Decimal(18, 2), row.TaxableIncome || 0);
            setClauses.push(`${detailCols.taxableincome.name} = @TaxableIncome`);
          }
          if (detailCols.dependenttaxdeduction && !detailCols.dependenttaxdeduction.isComputed) {
            req.input('DependentTaxDeduction', sql.Decimal(18, 2), row.DependentTaxDeduction || 0);
            setClauses.push(`${detailCols.dependenttaxdeduction.name} = @DependentTaxDeduction`);
          }
          if (detailCols.netsalary && !detailCols.netsalary.isComputed) {
            req.input('NetSalary', sql.Decimal(18, 2), row.NetSalary);
            setClauses.push(`${detailCols.netsalary.name} = @NetSalary`);
          }
          if (detailCols.paymentstatus && !detailCols.paymentstatus.isComputed) {
            req.input('PaymentStatus', sql.NVarChar(50), 'Dự thảo');
            setClauses.push(`${detailCols.paymentstatus.name} = @PaymentStatus`);
          }
          if (detailCols.updatedat && !detailCols.updatedat.isComputed) {
            setClauses.push(`${detailCols.updatedat.name} = SYSDATETIME()`);
          }

          await req.query(`
            UPDATE tblPayrollDetail
            SET ${setClauses.join(', ')}
            WHERE DetailId = @DetailId
          `);
        } else {
          req.input('PeriodId', sql.Int, periodId);
          req.input('EmployeeId', sql.Int, row.EmployeeId);
          const colsArr = [
            'PeriodId', 'EmployeeId', 'ActualWorkDays', 'PaidLeaveDays', 'UnpaidLeaveDays',
            'OvertimeHours', 'BaseSalary', 'ActualBaseSalary', 'TotalAllowance', 'OvertimePay',
            'TotalGrossSalary', 'BhxhDeduction', 'BhytDeduction', 'BhtnDeduction', 'PersonalTaxDeduction'
          ];
          const valsArr = [
            '@PeriodId', '@EmployeeId', '@ActualWorkDays', '@PaidLeaveDays', '@UnpaidLeaveDays',
            '@OvertimeHours', '@BaseSalary', '@ActualBaseSalary', '@TotalAllowance', '@OvertimePay',
            '@TotalGrossSalary', '@BhxhDeduction', '@BhytDeduction', '@BhtnDeduction', '@PersonalTaxDeduction'
          ];

          if (detailCols.personalincometax && !detailCols.personalincometax.isComputed) {
            req.input('PersonalIncomeTax', sql.Decimal(18, 2), row.PersonalTaxDeduction);
            colsArr.push(detailCols.personalincometax.name);
            valsArr.push('@PersonalIncomeTax');
          }
          if (detailCols.taxableincome && !detailCols.taxableincome.isComputed) {
            req.input('TaxableIncome', sql.Decimal(18, 2), row.TaxableIncome || 0);
            colsArr.push(detailCols.taxableincome.name);
            valsArr.push('@TaxableIncome');
          }
          if (detailCols.dependenttaxdeduction && !detailCols.dependenttaxdeduction.isComputed) {
            req.input('DependentTaxDeduction', sql.Decimal(18, 2), row.DependentTaxDeduction || 0);
            colsArr.push(detailCols.dependenttaxdeduction.name);
            valsArr.push('@DependentTaxDeduction');
          }
          if (detailCols.netsalary && !detailCols.netsalary.isComputed) {
            req.input('NetSalary', sql.Decimal(18, 2), row.NetSalary);
            colsArr.push(detailCols.netsalary.name);
            valsArr.push('@NetSalary');
          }
          if (detailCols.paymentstatus && !detailCols.paymentstatus.isComputed) {
            req.input('PaymentStatus', sql.NVarChar(50), 'Dự thảo');
            colsArr.push(detailCols.paymentstatus.name);
            valsArr.push('@PaymentStatus');
          }

          await req.query(`
            INSERT INTO tblPayrollDetail (${colsArr.join(', ')})
            VALUES (${valsArr.join(', ')})
          `);
        }
      }

      const totals = await this.syncPeriodTotals(transaction, periodId);
      await transaction.commit();

      const updatedPeriod = await this.getPeriodById(periodId, pool);
      const updatedDetails = await this.getDetailsByPeriod({ periodId });

      return {
        period: updatedPeriod,
        totals,
        details: updatedDetails
      };
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  }

  static async updateDetailAndSyncPeriod(detailId, payload) {
    const pool = await connectDb();
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      const detailCols = await inspectTableColumns(transaction, 'tblPayrollDetail');

      const curReq = new sql.Request(transaction);
      curReq.input('detailId', sql.Int, detailId);
      const curRes = await curReq.query(`
        SELECT pd.DetailId, pd.PeriodId, CAST(ISNULL(pp.IsLocked, 0) AS BIT) AS IsLocked
        FROM tblPayrollDetail pd
        INNER JOIN tblPayrollPeriod pp ON pd.PeriodId = pp.PeriodId
        WHERE pd.DetailId = @detailId
      `);

      const current = curRes.recordset[0];
      if (!current) {
        throw new Error('Không tìm thấy chi tiết thành phần lương của nhân viên!');
      }
      if (current.IsLocked) {
        throw new Error('Kỳ lương này đã khóa sổ! Không thể chỉnh sửa dữ liệu.');
      }

      const updReq = new sql.Request(transaction);
      updReq.input('DetailId', sql.Int, detailId);
      updReq.input('ActualWorkDays', sql.Decimal(5, 1), payload.ActualWorkDays);
      updReq.input('PaidLeaveDays', sql.Decimal(5, 1), payload.PaidLeaveDays);
      updReq.input('UnpaidLeaveDays', sql.Decimal(5, 1), payload.UnpaidLeaveDays);
      updReq.input('OvertimeHours', sql.Decimal(6, 2), payload.OvertimeHours);
      updReq.input('BaseSalary', sql.Decimal(18, 2), payload.BaseSalary);
      updReq.input('ActualBaseSalary', sql.Decimal(18, 2), payload.ActualBaseSalary);
      updReq.input('TotalAllowance', sql.Decimal(18, 2), payload.TotalAllowance);
      updReq.input('OvertimePay', sql.Decimal(18, 2), payload.OvertimePay);
      updReq.input('TotalGrossSalary', sql.Decimal(18, 2), payload.TotalGrossSalary);
      updReq.input('BhxhDeduction', sql.Decimal(18, 2), payload.BhxhDeduction);
      updReq.input('BhytDeduction', sql.Decimal(18, 2), payload.BhytDeduction);
      updReq.input('BhtnDeduction', sql.Decimal(18, 2), payload.BhtnDeduction);
      updReq.input('PersonalTaxDeduction', sql.Decimal(18, 2), payload.PersonalTaxDeduction);

      const setClauses = [
        'ActualWorkDays = @ActualWorkDays',
        'PaidLeaveDays = @PaidLeaveDays',
        'UnpaidLeaveDays = @UnpaidLeaveDays',
        'OvertimeHours = @OvertimeHours',
        'BaseSalary = @BaseSalary',
        'ActualBaseSalary = @ActualBaseSalary',
        'TotalAllowance = @TotalAllowance',
        'OvertimePay = @OvertimePay',
        'TotalGrossSalary = @TotalGrossSalary',
        'BhxhDeduction = @BhxhDeduction',
        'BhytDeduction = @BhytDeduction',
        'BhtnDeduction = @BhtnDeduction',
        'PersonalTaxDeduction = @PersonalTaxDeduction'
      ];

      if (detailCols.personalincometax && !detailCols.personalincometax.isComputed) {
        updReq.input('PersonalIncomeTax', sql.Decimal(18, 2), payload.PersonalTaxDeduction);
        setClauses.push(`${detailCols.personalincometax.name} = @PersonalIncomeTax`);
      }
      if (detailCols.netsalary && !detailCols.netsalary.isComputed) {
        updReq.input('NetSalary', sql.Decimal(18, 2), payload.NetSalary);
        setClauses.push(`${detailCols.netsalary.name} = @NetSalary`);
      }
      if (detailCols.updatedat && !detailCols.updatedat.isComputed) {
        setClauses.push(`${detailCols.updatedat.name} = SYSDATETIME()`);
      }

      await updReq.query(`
        UPDATE tblPayrollDetail
        SET ${setClauses.join(', ')}
        WHERE DetailId = @DetailId
      `);

      await this.syncPeriodTotals(transaction, current.PeriodId);
      await transaction.commit();

      const updatedDetail = await this.getDetailById(detailId, pool);
      const updatedPeriod = await this.getPeriodById(current.PeriodId, pool);

      return {
        detail: updatedDetail,
        period: updatedPeriod
      };
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  }

  static async setPeriodLockStatusById(periodId, isLocked, userId = null) {
    const pool = await connectDb();
    const periodCols = await inspectTableColumns(pool, 'tblPayrollPeriod');
    const detailCols = await inspectTableColumns(pool, 'tblPayrollDetail');

    const existing = await this.getPeriodById(periodId, pool);
    if (!existing) {
      throw new Error('Không tìm thấy kỳ lương!');
    }

    const nextLockState =
      isLocked !== undefined && isLocked !== null
        ? isLocked === true || isLocked === 1 || isLocked === 'true'
          ? 1
          : 0
        : existing.IsLocked
        ? 0
        : 1;

    const req = pool.request();
    req.input('periodId', sql.Int, periodId);
    req.input('isLocked', sql.Bit, nextLockState);
    req.input('lockedBy', sql.Int, nextLockState === 1 ? userId || null : null);

    const setClauses = ['IsLocked = @isLocked', 'LockedByUserId = @lockedBy'];
    if (periodCols.lockedat && !periodCols.lockedat.isComputed) {
      setClauses.push('LockedAt = CASE WHEN @isLocked = 1 THEN SYSDATETIME() ELSE NULL END');
    }

    await req.query(`
      UPDATE tblPayrollPeriod
      SET ${setClauses.join(', ')}
      WHERE PeriodId = @periodId
    `);

    if (detailCols.paymentstatus && !detailCols.paymentstatus.isComputed) {
      const detReq = pool.request();
      detReq.input('periodId', sql.Int, periodId);
      detReq.input('statusText', sql.NVarChar(50), nextLockState === 1 ? 'Đã chốt' : 'Dự thảo');
      await detReq.query(`UPDATE tblPayrollDetail SET ${detailCols.paymentstatus.name} = @statusText WHERE PeriodId = @periodId`);
    }

    return await this.getPeriodById(periodId, pool);
  }

  static async deletePeriodById(periodId) {
    const pool = await connectDb();
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      const existing = await this.getPeriodById(periodId, transaction);
      if (!existing) {
        const err = new Error('Không tìm thấy kỳ tính lương cần xóa!');
        err.statusCode = 404;
        throw err;
      }

      if (existing.IsLocked) {
        const err = new Error(
          `Kỳ lương "[${existing.PeriodCode}] ${existing.PeriodName}" đang ở trạng thái Đã khóa sổ, vui lòng mở khóa trước khi xóa!`
        );
        err.statusCode = 400;
        throw err;
      }

      const delDetailsReq = new sql.Request(transaction);
      delDetailsReq.input('periodId', sql.Int, periodId);
      const delDetailsRes = await delDetailsReq.query(`
        DELETE FROM tblPayrollDetail
        WHERE PeriodId = @periodId
      `);

      const delPeriodReq = new sql.Request(transaction);
      delPeriodReq.input('periodId', sql.Int, periodId);
      await delPeriodReq.query(`
        DELETE FROM tblPayrollPeriod
        WHERE PeriodId = @periodId
      `);

      await transaction.commit();

      return {
        PeriodId: existing.PeriodId,
        PeriodCode: existing.PeriodCode,
        PeriodName: existing.PeriodName,
        deletedDetailsCount: delDetailsRes.rowsAffected?.[0] || 0
      };
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  }

  static async getDepartments() {
    const pool = await connectDb();
    const res = await pool.request().query(`
      SELECT DepartmentId, DepartmentName
      FROM tblDepartment
      ORDER BY DepartmentId ASC
    `);
    return res.recordset || [];
  }

  static async getPayrollReports({ year, periodCode, departmentId } = {}) {
    const pool = await connectDb();
    await ensurePayrollAuxTables(pool);

    const { config } = await this.getFormulaConfig();
    const nldRate = (Number(config.bhxhNLD) || 8) + (Number(config.bhytNLD) || 1.5) + (Number(config.bhtnNLD) || 1);
    const dnRate = (Number(config.bhxhDN) || 17.5) + (Number(config.bhytDN) || 3) + (Number(config.bhtnDN) || 1) + (Number(config.kpcdDN) || 2);

    const periodsRes = await pool.request().query(`
      SELECT PeriodId, PeriodCode, PeriodName, StandardWorkDays, TotalGrossPay, TotalNetPay, IsLocked,
             CONVERT(varchar, LockedAt, 120) AS LockedAt
      FROM tblPayrollPeriod
      ORDER BY PeriodCode DESC
    `);
    const allPeriods = periodsRes.recordset || [];

    const deptRes = await pool.request().query(`
      SELECT DepartmentId, DepartmentCode, DepartmentName
      FROM tblDepartment
      ORDER BY DepartmentName ASC
    `);
    const departments = deptRes.recordset || [];

    const availableYearsSet = new Set();
    allPeriods.forEach((p) => {
      if (p.PeriodCode && p.PeriodCode.includes('-')) {
        availableYearsSet.add(p.PeriodCode.split('-')[0]);
      }
    });
    const currentYear = String(new Date().getFullYear());
    availableYearsSet.add(currentYear);
    const availableYears = Array.from(availableYearsSet).sort((a, b) => Number(b) - Number(a));

    const targetYear = year ? String(year) : (allPeriods[0]?.PeriodCode?.split('-')[0] || currentYear);

    const deptFilterId = departmentId && departmentId !== 'all' ? Number(departmentId) : null;

    const monthlyReq = pool.request()
      .input('YearPrefix', sql.VarChar(10), `${targetYear}-%`);
    let deptJoinFilter = '';
    if (deptFilterId) {
      monthlyReq.input('DeptId', sql.Int, deptFilterId);
      deptJoinFilter = 'AND e.DepartmentId = @DeptId';
    }

    const monthlyRes = await monthlyReq.query(`
      SELECT
        p.PeriodId,
        p.PeriodCode,
        p.PeriodName,
        p.IsLocked,
        COUNT(d.EmployeeId) AS EmpCount,
        ISNULL(SUM(d.TotalGrossSalary), 0) AS TotalGross,
        ISNULL(SUM(d.TaxableIncome), 0) AS TotalTaxableIncome,
        ISNULL(SUM(d.BhxhDeduction + d.BhytDeduction + d.BhtnDeduction), 0) AS TotalBhNld,
        ISNULL(SUM(d.PersonalIncomeTax), 0) AS TotalTax,
        ISNULL(SUM(d.NetSalary), 0) AS TotalNet,
        ISNULL(SUM(ISNULL(e.InsuranceSalary, 0)), 0) AS TotalInsuranceBase
      FROM tblPayrollPeriod p
      LEFT JOIN tblPayrollDetail d ON p.PeriodId = d.PeriodId
      LEFT JOIN tblEmployee e ON d.EmployeeId = e.EmployeeId
      WHERE p.PeriodCode LIKE @YearPrefix ${deptJoinFilter}
      GROUP BY p.PeriodId, p.PeriodCode, p.PeriodName, p.IsLocked
      ORDER BY p.PeriodCode ASC
    `);

    const monthlyReport = (monthlyRes.recordset || []).map((m) => {
      const totalGross = Number(m.TotalGross) || 0;
      const totalBhNld = Number(m.TotalBhNld) || 0;
      const insBase = Number(m.TotalInsuranceBase) || (nldRate > 0 ? totalBhNld / (nldRate / 100) : 0);
      const totalBhDn = Math.round(insBase * (dnRate / 100));
      const totalEmployerCost = Math.round(totalGross + totalBhDn);
      return {
        periodId: m.PeriodId,
        periodCode: m.PeriodCode,
        periodName: m.PeriodName || `Kỳ lương ${m.PeriodCode}`,
        isLocked: Boolean(m.IsLocked),
        empCount: Number(m.EmpCount) || 0,
        totalGross,
        totalTaxableIncome: Number(m.TotalTaxableIncome) || 0,
        totalBhNld,
        totalBhDn,
        totalTax: Number(m.TotalTax) || 0,
        totalNet: Number(m.TotalNet) || 0,
        totalEmployerCost
      };
    });

    const taxReq = pool.request()
      .input('YearPrefix', sql.VarChar(10), `${targetYear}-%`);
    if (deptFilterId) {
      taxReq.input('DeptId', sql.Int, deptFilterId);
    }

    const taxRes = await taxReq.query(`
      SELECT
        e.EmployeeId,
        e.EmployeeCode,
        e.FullName,
        ISNULL(e.TaxCode, '') AS TaxCode,
        ISNULL(e.DependentsCount, 0) AS DependentsCount,
        ISNULL(dep.DepartmentName, N'Chưa phân phòng') AS DepartmentName,
        COUNT(DISTINCT p.PeriodId) AS MonthsCount,
        ISNULL(SUM(d.TotalGrossSalary), 0) AS TotalGross,
        ISNULL(SUM(d.BhxhDeduction + d.BhytDeduction + d.BhtnDeduction), 0) AS TotalBh,
        ISNULL(SUM(d.PersonalTaxDeduction + d.DependentTaxDeduction), 0) AS TotalDeduction,
        ISNULL(SUM(d.TaxableIncome), 0) AS TotalTaxableIncome,
        ISNULL(SUM(d.PersonalIncomeTax), 0) AS TotalTax,
        ISNULL(SUM(d.NetSalary), 0) AS TotalNet
      FROM tblPayrollDetail d
      JOIN tblPayrollPeriod p ON d.PeriodId = p.PeriodId
      JOIN tblEmployee e ON d.EmployeeId = e.EmployeeId
      LEFT JOIN tblDepartment dep ON e.DepartmentId = dep.DepartmentId
      WHERE p.PeriodCode LIKE @YearPrefix ${deptFilterId ? 'AND e.DepartmentId = @DeptId' : ''}
      GROUP BY e.EmployeeId, e.EmployeeCode, e.FullName, e.TaxCode, e.DependentsCount, dep.DepartmentName
      ORDER BY e.EmployeeCode ASC
    `);

    const taxSettlement = (taxRes.recordset || []).map((row) => ({
      employeeId: row.EmployeeId,
      employeeCode: row.EmployeeCode,
      fullName: row.FullName,
      taxCode: row.TaxCode || 'Chưa cập nhật',
      dependentsCount: Number(row.DependentsCount) || 0,
      departmentName: row.DepartmentName,
      monthsCount: Number(row.MonthsCount) || 0,
      totalGross: Number(row.TotalGross) || 0,
      totalBh: Number(row.TotalBh) || 0,
      totalDeduction: Number(row.TotalDeduction) || 0,
      totalTaxableIncome: Number(row.TotalTaxableIncome) || 0,
      totalTax: Number(row.TotalTax) || 0,
      totalNet: Number(row.TotalNet) || 0
    }));

    const yearPeriods = allPeriods.filter((p) => p.PeriodCode && p.PeriodCode.startsWith(`${targetYear}-`));
    const selectedBankPeriod = periodCode && allPeriods.some((p) => p.PeriodCode === periodCode)
      ? periodCode
      : (yearPeriods[0]?.PeriodCode || allPeriods[0]?.PeriodCode || `${targetYear}-11`);

    const bankReq = pool.request()
      .input('PeriodCode', sql.VarChar(10), selectedBankPeriod);
    if (deptFilterId) {
      bankReq.input('DeptId', sql.Int, deptFilterId);
    }

    const bankRes = await bankReq.query(`
      SELECT
        e.EmployeeId,
        e.EmployeeCode,
        e.FullName,
        ISNULL(e.BankName, N'Chưa cập nhật') AS BankName,
        ISNULL(e.BankAccountNumber, N'Chưa cập nhật') AS BankAccountNumber,
        ISNULL(dep.DepartmentName, N'Chưa phân phòng') AS DepartmentName,
        d.NetSalary,
        d.PaymentStatus,
        p.PeriodCode,
        p.IsLocked
      FROM tblPayrollDetail d
      JOIN tblPayrollPeriod p ON d.PeriodId = p.PeriodId
      JOIN tblEmployee e ON d.EmployeeId = e.EmployeeId
      LEFT JOIN tblDepartment dep ON e.DepartmentId = dep.DepartmentId
      WHERE p.PeriodCode = @PeriodCode ${deptFilterId ? 'AND e.DepartmentId = @DeptId' : ''}
      ORDER BY e.EmployeeCode ASC
    `);

    let bankPayout = (bankRes.recordset || []).map((b) => ({
      employeeId: b.EmployeeId,
      employeeCode: b.EmployeeCode,
      fullName: b.FullName,
      departmentName: b.DepartmentName,
      bankName: b.BankName,
      bankAccountNumber: b.BankAccountNumber,
      amount: Number(b.NetSalary) || 0,
      paymentStatus: b.PaymentStatus || (b.IsLocked ? 'Đã chốt' : 'Dự thảo'),
      note: `Thanh toan luong ky ${b.PeriodCode} - ${b.EmployeeCode} ${b.FullName}`
    }));

    if (monthlyReport.length === 0 && targetYear === currentYear) {
      const curMonth = new Date().getMonth() + 1;
      const liveAgg = await this.aggregatePayrollData({ year: Number(targetYear), month: curMonth });
      const liveRows = (liveAgg.rows || []).filter((r) => !deptFilterId || Number(r.DepartmentId) === deptFilterId);

      if (liveRows.length > 0) {
        const totalGross = liveRows.reduce((s, r) => s + (Number(r.TotalGrossSalary) || 0), 0);
        const totalTaxableIncome = liveRows.reduce((s, r) => s + (Number(r.TaxableIncome) || 0), 0);
        const totalBhNld = liveRows.reduce((s, r) => s + (Number(r.BhxhDeduction) || 0) + (Number(r.BhytDeduction) || 0) + (Number(r.BhtnDeduction) || 0), 0);
        const insBase = liveRows.reduce((s, r) => s + (Number(r.InsuranceSalary) || 0), 0);
        const totalBhDn = Math.round(insBase * (dnRate / 100));
        const totalTax = liveRows.reduce((s, r) => s + (Number(r.PersonalIncomeTax) || 0), 0);
        const totalNet = liveRows.reduce((s, r) => s + (Number(r.NetSalary) || 0), 0);

        monthlyReport.push({
          periodId: 0,
          periodCode: liveAgg.periodCode,
          periodName: `${liveAgg.periodName} (Tạm tính)`,
          isLocked: false,
          empCount: liveRows.length,
          totalGross,
          totalTaxableIncome,
          totalBhNld,
          totalBhDn,
          totalTax,
          totalNet,
          totalEmployerCost: Math.round(totalGross + totalBhDn)
        });

        liveRows.forEach((r) => {
          const bh = (Number(r.BhxhDeduction) || 0) + (Number(r.BhytDeduction) || 0) + (Number(r.BhtnDeduction) || 0);
          const deduction = (Number(r.PersonalTaxDeduction) || 0) + (Number(r.DependentTaxDeduction) || 0);
          taxSettlement.push({
            employeeId: r.EmployeeId,
            employeeCode: r.EmployeeCode,
            fullName: r.FullName,
            taxCode: r.TaxCode || 'Chưa cập nhật',
            dependentsCount: Number(r.DependentsCount) || 0,
            departmentName: r.DepartmentName || 'Chưa phân phòng',
            monthsCount: 1,
            totalGross: Number(r.TotalGrossSalary) || 0,
            totalBh: bh,
            totalDeduction: deduction,
            totalTaxableIncome: Number(r.TaxableIncome) || 0,
            totalTax: Number(r.PersonalIncomeTax) || 0,
            totalNet: Number(r.NetSalary) || 0
          });
        });

        bankPayout = liveRows.map((r) => ({
          employeeId: r.EmployeeId,
          employeeCode: r.EmployeeCode,
          fullName: r.FullName,
          departmentName: r.DepartmentName || 'Chưa phân phòng',
          bankName: r.BankName || 'Chưa cập nhật',
          bankAccountNumber: r.BankAccountNumber || 'Chưa cập nhật',
          amount: Number(r.NetSalary) || 0,
          paymentStatus: 'Dự thảo',
          note: `Thanh toan luong ky ${liveAgg.periodCode} - ${r.EmployeeCode} ${r.FullName}`
        }));

        if (allPeriods.length === 0) {
          allPeriods.push({
            PeriodId: 0,
            PeriodCode: liveAgg.periodCode,
            PeriodName: liveAgg.periodName,
            IsLocked: false
          });
        }
      }
    }

    const annualSummary = monthlyReport.reduce(
      (acc, m) => ({
        totalGross: acc.totalGross + m.totalGross,
        totalTaxableIncome: acc.totalTaxableIncome + m.totalTaxableIncome,
        totalBhNld: acc.totalBhNld + m.totalBhNld,
        totalBhDn: acc.totalBhDn + m.totalBhDn,
        totalTax: acc.totalTax + m.totalTax,
        totalNet: acc.totalNet + m.totalNet,
        totalEmployerCost: acc.totalEmployerCost + m.totalEmployerCost
      }),
      {
        totalGross: 0,
        totalTaxableIncome: 0,
        totalBhNld: 0,
        totalBhDn: 0,
        totalTax: 0,
        totalNet: 0,
        totalEmployerCost: 0
      }
    );

    return {
      year: targetYear,
      selectedBankPeriod,
      availableYears,
      periods: allPeriods,
      departments,
      rates: { nldRate, dnRate },
      annualSummary,
      monthlyReport,
      taxSettlement,
      bankPayout
    };
  }
}
