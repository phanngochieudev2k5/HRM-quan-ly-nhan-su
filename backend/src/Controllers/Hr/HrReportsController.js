import ExcelJS from 'exceljs';
import { HrReportsService } from '../../Services/HrReportsService.js';
import { sendError, sendSuccess } from '../../Utils/ResponseHelper.js';

const validReportTypes = new Set(['turnover', 'tenure', 'overview']);
const validTenureBuckets = new Set(['lt6', '6to12', '1to3', '3to5', 'gt5']);

function parseDate(value, fallback, name) {
  if (value === undefined || value === '') return fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Tham số ${name} phải có định dạng YYYY-MM-DD.`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error(`Tham số ${name} không phải ngày hợp lệ.`);
  }
  return value;
}

function getLocalDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function parseOptionalId(value, name) {
  if (value === undefined || value === '' || value === 'all') return null;
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1) throw new Error(`Tham số ${name} không hợp lệ.`);
  return id;
}

function parseFilters(query) {
  const today = getLocalDate();
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const fromDate = parseDate(query.fromDate, yearStart, 'fromDate');
  const toDate = parseDate(query.toDate, today, 'toDate');
  if (fromDate > toDate) throw new Error('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  const start = new Date(`${fromDate}T00:00:00.000Z`);
  const end = new Date(`${toDate}T00:00:00.000Z`);
  const monthSpan = (end.getUTCFullYear() - start.getUTCFullYear()) * 12
    + end.getUTCMonth() - start.getUTCMonth() + 1;
  if (monthSpan > 120) throw new Error('Khoảng thời gian báo cáo không được vượt quá 10 năm.');

  const reportType = query.reportType || 'turnover';
  if (!validReportTypes.has(reportType)) throw new Error('Loại báo cáo không hợp lệ.');

  const workStatus = query.workStatus || 'all';
  if (typeof workStatus !== 'string' || workStatus.length > 50) {
    throw new Error('Trạng thái nhân sự không hợp lệ.');
  }

  const tenureBucket = query.tenureBucket || null;
  if (tenureBucket && !validTenureBuckets.has(tenureBucket)) {
    throw new Error('Nhóm thâm niên không hợp lệ.');
  }

  const page = Number(query.page || 1);
  const pageSize = Number(query.pageSize || 20);
  if (!Number.isInteger(page) || page < 1 || page > 1000000
    || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new Error('Tham số phân trang không hợp lệ (pageSize tối đa 100).');
  }

  return {
    reportType,
    fromDate,
    toDate,
    departmentId: parseOptionalId(query.departmentId, 'departmentId'),
    positionId: parseOptionalId(query.positionId, 'positionId'),
    workStatus,
    tenureBucket,
    search: (query.search || '').trim().slice(0, 100),
    page,
    pageSize,
  };
}

const employeeColumns = [
  ['employeeCode', 'Mã nhân viên'],
  ['fullName', 'Họ và tên'],
  ['departmentName', 'Phòng ban'],
  ['positionName', 'Chức vụ'],
  ['hireDate', 'Ngày vào làm'],
  ['tenureYears', 'Thâm niên (năm)'],
  ['workStatus', 'Trạng thái nhân sự'],
  ['contractStatus', 'Trạng thái hợp đồng'],
  ['email', 'Email'],
  ['phone', 'Điện thoại'],
];

function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function asRows(items, columns) {
  return [
    columns.map(([, label]) => label),
    ...items.map((item) => columns.map(([key]) => item[key] ?? '')),
  ];
}

function formatDisplayDate(value) {
  const [year, month, day] = value.split('-');
  return `${day}/${month}/${year}`;
}

function getReportSubtitle(filters) {
  const statusLabels = {
    all: 'Tất cả trạng thái',
    active: 'Đang làm việc tại mốc báo cáo',
    terminated: 'Đã nghỉ việc tại mốc báo cáo',
  };
  const department = filters.departmentId === 'all'
    ? 'Tất cả phòng ban'
    : `Mã phòng ban ${filters.departmentId}`;
  const position = filters.positionId === 'all'
    ? 'Tất cả chức vụ'
    : `Mã chức vụ ${filters.positionId}`;
  const details = [
    `Kỳ báo cáo: ${formatDisplayDate(filters.fromDate)} – ${formatDisplayDate(filters.toDate)}`,
    department,
    position,
    statusLabels[filters.workStatus] || filters.workStatus,
  ];
  if (filters.search) details.push(`Tìm kiếm: ${filters.search}`);
  return details.join('  |  ');
}

function addStyledSheet(workbook, {
  name,
  title,
  subtitle,
  headers,
  rows,
  widths,
  numberFormats = {},
  centeredColumns = [],
  filterable = true,
}) {
  const sheet = workbook.addWorksheet(name, {
    properties: { tabColor: { argb: 'FF0EA5E9' }, defaultRowHeight: 25 },
    views: [{
      state: 'frozen',
      xSplit: 1,
      ySplit: 4,
      topLeftCell: 'B5',
      showGridLines: false,
    }],
  });
  const lastColumn = headers.length;
  const lastRow = 4 + rows.length;

  sheet.columns = widths.map((width) => ({ width }));
  sheet.mergeCells(1, 1, 1, lastColumn);
  sheet.getCell(1, 1).value = title;
  sheet.mergeCells(2, 1, 2, lastColumn);
  sheet.getCell(2, 1).value = subtitle;
  sheet.getRow(1).height = 34;
  sheet.getRow(2).height = 26;
  sheet.getRow(3).height = 9;
  sheet.addRow(headers);
  rows.forEach((row) => sheet.addRow(row));

  sheet.getRow(1).eachCell({ includeEmpty: true }, (cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F3B5D' } };
    cell.font = { name: 'Aptos Display', size: 16, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  sheet.getRow(2).eachCell({ includeEmpty: true }, (cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } };
    cell.font = { name: 'Aptos', size: 10, color: { argb: 'FF334155' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  });

  const heading = sheet.getRow(4);
  heading.height = 32;
  heading.eachCell({ includeEmpty: true }, (cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0284C7' } };
    cell.font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF0369A1' } },
      bottom: { style: 'thin', color: { argb: 'FF0369A1' } },
      left: { style: 'thin', color: { argb: 'FFE0F2FE' } },
      right: { style: 'thin', color: { argb: 'FFE0F2FE' } },
    };
  });

  for (let rowNumber = 5; rowNumber <= lastRow; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    row.height = 27;
    row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: rowNumber % 2 === 0 ? 'FFF0F9FF' : 'FFFFFFFF' },
      };
      cell.font = { name: 'Aptos', size: 10, color: { argb: 'FF1E293B' } };
      cell.alignment = {
        vertical: 'middle',
        horizontal: centeredColumns.includes(columnNumber) ? 'center' : 'left',
        wrapText: true,
      };
      cell.border = {
        bottom: { style: 'hair', color: { argb: 'FFCBD5E1' } },
      };
      if (numberFormats[columnNumber]) cell.numFmt = numberFormats[columnNumber];
    });
  }

  if (filterable) {
    sheet.autoFilter = {
      from: { row: 4, column: 1 },
      to: { row: Math.max(lastRow, 4), column: lastColumn },
    };
  }
  sheet.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: '1:4',
    margins: { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
  };
  sheet.headerFooter.oddFooter = '&LHRM Enterprise&RTrang &P / &N';
  return sheet;
}

export class HrReportsController {
  static async getSummary(req, res) {
    let filters;
    try {
      filters = parseFilters(req.query);
    } catch (error) {
      return sendError(res, error.message, 400);
    }

    try {
      const report = await HrReportsService.getReport(filters);
      return sendSuccess(res, report, 'Lấy báo cáo nhân sự thành công.');
    } catch (error) {
      console.error('[HrReportsController.getSummary] Error:', error);
      return sendError(res, 'Không thể tải báo cáo nhân sự.', 500, error);
    }
  }

  static async export(req, res) {
    let filters;
    try {
      filters = parseFilters({ ...req.query, page: 1, pageSize: 100 });
    } catch (error) {
      return sendError(res, error.message, 400);
    }

    const format = String(req.query.format || '').toLowerCase();
    if (!['xlsx', 'csv'].includes(format)) {
      return sendError(res, 'Định dạng xuất phải là xlsx hoặc csv.', 400);
    }

    try {
      const report = await HrReportsService.getReport(filters, { exportAll: true });
      if (report.pagination.total > report.employees.length) {
        return sendError(
          res,
          `Báo cáo có ${report.pagination.total} dòng, vượt giới hạn xuất 50.000 dòng.`,
          413,
        );
      }

      const rows = asRows(report.employees, employeeColumns);
      const filename = `hr-report-${filters.reportType}-${filters.fromDate}-${filters.toDate}`;

      if (format === 'csv') {
        const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}.csv"`);
        return res.status(200).send(csv);
      }

      const subtitle = getReportSubtitle(report.filters);
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'HRM Enterprise';
      workbook.subject = 'Báo cáo nhân sự tổng hợp';
      workbook.title = 'Báo cáo Nhân sự tổng hợp';
      workbook.created = new Date();

      const employeeRows = report.employees.map((employee) => employeeColumns.map(([key]) => {
        if (key === 'hireDate' && employee[key]) {
          return new Date(`${employee[key]}T00:00:00.000Z`);
        }
        return employee[key] ?? '';
      }));
      const employeeSheet = addStyledSheet(workbook, {
        name: 'Danh sách nhân sự',
        title: 'BÁO CÁO NHÂN SỰ TỔNG HỢP',
        subtitle,
        headers: employeeColumns.map(([, label]) => label),
        rows: employeeRows,
        widths: [16, 28, 26, 28, 16, 18, 24, 25, 34, 18],
        numberFormats: { 1: '@', 5: 'dd/mm/yyyy', 6: '0.00', 10: '@' },
        centeredColumns: [1, 5, 6],
      });
      employeeSheet.getColumn(6).numFmt = '0.00 "năm"';
      employeeSheet.getColumn(9).alignment = { vertical: 'middle', wrapText: true };
      employeeSheet.getColumn(10).numFmt = '@';

      const summaryRows = [
        ['Đầu kỳ', report.kpis.openingHeadcount],
        ['Tuyển mới', report.kpis.newHires],
        ['Nghỉ việc', report.kpis.terminations],
        ['Cuối kỳ', report.kpis.closingHeadcount],
        ['Tỷ lệ nghỉ việc', report.kpis.turnoverRate],
        ['Thâm niên trung bình', report.kpis.averageTenureYears],
        ['Thâm niên từ 3 năm', report.kpis.longTenureCount],
        ['Nhân sự mới dưới 6 tháng', report.kpis.newEmployeeShare],
      ];
      const summarySheet = addStyledSheet(workbook, {
        name: 'Tổng hợp',
        title: 'TỔNG QUAN & CHỈ SỐ NHÂN SỰ',
        subtitle,
        headers: ['Chỉ tiêu', 'Giá trị'],
        rows: summaryRows,
        widths: [38, 22],
        numberFormats: { 2: '0.0' },
        centeredColumns: [2],
        filterable: false,
      });
      summarySheet.getColumn(2).numFmt = '0.0';
      [9, 12].forEach((rowNumber) => {
        summarySheet.getCell(rowNumber, 2).numFmt = '0.0"%"';
      });
      summarySheet.getCell(10, 2).numFmt = '0.0 "năm"';

      addStyledSheet(workbook, {
        name: 'Biến động phòng ban',
        title: 'BIẾN ĐỘNG NHÂN SỰ THEO PHÒNG BAN',
        subtitle,
        headers: ['Phòng ban', 'Tuyển mới', 'Nghỉ việc', 'Cuối kỳ'],
        rows: report.departmentMovements.map((item) => [
          item.departmentName,
          item.newHires,
          item.terminations,
          item.closingHeadcount,
        ]),
        widths: [36, 18, 18, 18],
        numberFormats: { 2: '#,##0', 3: '#,##0', 4: '#,##0' },
        centeredColumns: [2, 3, 4],
      });
      addStyledSheet(workbook, {
        name: 'Biến động theo tháng',
        title: 'BIẾN ĐỘNG NHÂN SỰ THEO THÁNG',
        subtitle,
        headers: ['Tháng', 'Tuyển mới', 'Nghỉ việc'],
        rows: report.monthlyMovements.map((item) => [
          item.month,
          item.newHires,
          item.terminations,
        ]),
        widths: [24, 20, 20],
        numberFormats: { 2: '#,##0', 3: '#,##0' },
        centeredColumns: [2, 3],
      });
      addStyledSheet(workbook, {
        name: 'Thâm niên',
        title: 'PHÂN BỔ THÂM NIÊN NHÂN SỰ',
        subtitle,
        headers: ['Nhóm thâm niên', 'Số nhân viên', 'Tỷ trọng'],
        rows: report.tenureBuckets.map((item) => [
          item.label,
          item.count,
          item.percentage,
        ]),
        widths: [32, 22, 22],
        numberFormats: { 2: '#,##0', 3: '0.0"%"' },
        centeredColumns: [2, 3],
      });
      const buffer = await workbook.xlsx.writeBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${filename}.xlsx"`);
      return res.status(200).send(buffer);
    } catch (error) {
      console.error('[HrReportsController.export] Error:', error);
      return sendError(res, 'Không thể xuất báo cáo nhân sự.', 500, error);
    }
  }
}
