import React, { useState, useEffect, useMemo } from 'react';
import {
  FileSpreadsheet, FileText, CreditCard, Building2, Percent,
  Search, RefreshCw, AlertCircle, CheckCircle2
} from 'lucide-react';
import PayrollService from '../../../services/PayrollService';
import '../../../styles/roles/finance/PayrollReportsView.css';

export default function PayrollReportsView() {
  const [activeTab, setActiveTab] = useState('monthly');
  const [selectedYear, setSelectedYear] = useState('2026');
  const [selectedPeriod, setSelectedPeriod] = useState('');
  const [selectedDept, setSelectedDept] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState(null);

  const [reportData, setReportData] = useState({
    year: '2026',
    selectedBankPeriod: '',
    availableYears: ['2026', '2025'],
    periods: [],
    departments: [],
    rates: { nldRate: 10.5, dnRate: 23.5 },
    annualSummary: {
      totalGross: 0,
      totalTaxableIncome: 0,
      totalBhNld: 0,
      totalBhDn: 0,
      totalTax: 0,
      totalNet: 0,
      totalEmployerCost: 0
    },
    monthlyReport: [],
    taxSettlement: [],
    bankPayout: []
  });

  const showToast = (type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  };

  const formatMoney = (n) => Math.round(+n || 0).toLocaleString('vi-VN');
  const formatVND = (n) => `${formatMoney(n)} đ`;

  const loadReports = async (overrideYear, overridePeriod, overrideDept) => {
    try {
      setLoading(true);
      const yr = overrideYear !== undefined ? overrideYear : selectedYear;
      const pr = overridePeriod !== undefined ? overridePeriod : selectedPeriod;
      const dp = overrideDept !== undefined ? overrideDept : selectedDept;
      const data = await PayrollService.getReports({
        year: yr,
        period: pr || undefined,
        departmentId: dp
      });
      if (data) {
        setReportData(data);
        if (!overridePeriod && data.selectedBankPeriod) {
          setSelectedPeriod(data.selectedBankPeriod);
        }
      }
    } catch (err) {
      showToast('error', err.message || 'Không thể tải dữ liệu báo cáo lương');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReports();
  }, [selectedYear, selectedDept]);

  const handlePeriodChange = (newPeriod) => {
    setSelectedPeriod(newPeriod);
    loadReports(selectedYear, newPeriod, selectedDept);
  };

  const filteredTaxRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return reportData.taxSettlement || [];
    return (reportData.taxSettlement || []).filter((r) =>
      String(r.employeeCode || '').toLowerCase().includes(q) ||
      String(r.fullName || '').toLowerCase().includes(q) ||
      String(r.taxCode || '').toLowerCase().includes(q) ||
      String(r.departmentName || '').toLowerCase().includes(q)
    );
  }, [reportData.taxSettlement, searchTerm]);

  const filteredBankRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return reportData.bankPayout || [];
    return (reportData.bankPayout || []).filter((r) =>
      String(r.employeeCode || '').toLowerCase().includes(q) ||
      String(r.fullName || '').toLowerCase().includes(q) ||
      String(r.bankName || '').toLowerCase().includes(q) ||
      String(r.bankAccountNumber || '').toLowerCase().includes(q)
    );
  }, [reportData.bankPayout, searchTerm]);

  const totalBankAmount = useMemo(
    () => filteredBankRows.reduce((s, x) => s + (Number(x.amount) || 0), 0),
    [filteredBankRows]
  );

  const taxTotals = useMemo(
    () => filteredTaxRows.reduce(
      (acc, r) => ({
        gross: acc.gross + r.totalGross,
        tnct: acc.tnct + r.totalTaxableIncome,
        bh: acc.bh + r.totalBh,
        deduction: acc.deduction + r.totalDeduction,
        tax: acc.tax + r.totalTax
      }),
      { gross: 0, tnct: 0, bh: 0, deduction: 0, tax: 0 }
    ),
    [filteredTaxRows]
  );

  const exportToExcel = () => {
    let title = '';
    let fileName = '';
    let headers = [];
    let rowsHtml = '';
    let footerHtml = '';

    if (activeTab === 'monthly') {
      const list = reportData.monthlyReport || [];
      if (list.length === 0) {
        showToast('error', 'Không có dữ liệu chi phí lương để xuất Excel!');
        return;
      }
      title = `BÁO CÁO TỔNG HỢP CHI PHÍ LƯƠNG, BẢO HIỂM & THUẾ TNCN NĂM ${selectedYear}`;
      fileName = `Bao_cao_chi_phi_luong_${selectedYear}.xls`;
      headers = ['Kỳ lương', 'Trạng thái', 'Số NV', 'Tổng thu nhập (Gross)', 'TN tính thuế', `BH NLĐ (${reportData.rates?.nldRate || 10.5}%)`, `BH + KPCĐ DN (${reportData.rates?.dnRate || 23.5}%)`, 'Thuế TNCN', 'Thực lĩnh (Net)', 'Tổng chi phí DN'];
      rowsHtml = list.map((m) => `
        <tr>
          <td>${m.periodCode}</td>
          <td>${m.isLocked ? 'Đã chốt' : 'Dự thảo'}</td>
          <td style="text-align:center">${m.empCount}</td>
          <td style="text-align:right">${formatMoney(m.totalGross)}</td>
          <td style="text-align:right">${formatMoney(m.totalTaxableIncome)}</td>
          <td style="text-align:right">${formatMoney(m.totalBhNld)}</td>
          <td style="text-align:right">${formatMoney(m.totalBhDn)}</td>
          <td style="text-align:right">${formatMoney(m.totalTax)}</td>
          <td style="text-align:right">${formatMoney(m.totalNet)}</td>
          <td style="text-align:right">${formatMoney(m.totalEmployerCost)}</td>
        </tr>
      `).join('');
      const s = reportData.annualSummary;
      footerHtml = `
        <tr style="font-weight:bold;background:#f1f5f9">
          <td colspan="3">TỔNG CỘNG NĂM ${selectedYear}</td>
          <td style="text-align:right">${formatMoney(s.totalGross)}</td>
          <td style="text-align:right">${formatMoney(s.totalTaxableIncome)}</td>
          <td style="text-align:right">${formatMoney(s.totalBhNld)}</td>
          <td style="text-align:right">${formatMoney(s.totalBhDn)}</td>
          <td style="text-align:right">${formatMoney(s.totalTax)}</td>
          <td style="text-align:right">${formatMoney(s.totalNet)}</td>
          <td style="text-align:right">${formatMoney(s.totalEmployerCost)}</td>
        </tr>
      `;
    } else if (activeTab === 'tax') {
      if (filteredTaxRows.length === 0) {
        showToast('error', 'Không có dữ liệu quyết toán thuế TNCN để xuất Excel!');
        return;
      }
      title = `BẢNG KÊ QUYẾT TOÁN THUẾ THU NHẬP CÁ NHÂN NĂM ${selectedYear}`;
      fileName = `Quyet_toan_thue_TNCN_${selectedYear}.xls`;
      headers = ['Mã NV', 'Họ và tên', 'Phòng ban', 'Mã số thuế', 'Số NPT', 'Số kỳ', 'Tổng Gross', 'BH bắt buộc', 'Giảm trừ gia cảnh', 'TN tính thuế', 'Thuế TNCN đã khấu trừ'];
      rowsHtml = filteredTaxRows.map((r) => `
        <tr>
          <td>${r.employeeCode}</td>
          <td>${r.fullName}</td>
          <td>${r.departmentName}</td>
          <td style="mso-number-format:'\\@'">${r.taxCode}</td>
          <td style="text-align:center">${r.dependentsCount}</td>
          <td style="text-align:center">${r.monthsCount}</td>
          <td style="text-align:right">${formatMoney(r.totalGross)}</td>
          <td style="text-align:right">${formatMoney(r.totalBh)}</td>
          <td style="text-align:right">${formatMoney(r.totalDeduction)}</td>
          <td style="text-align:right">${formatMoney(r.totalTaxableIncome)}</td>
          <td style="text-align:right">${formatMoney(r.totalTax)}</td>
        </tr>
      `).join('');
      footerHtml = `
        <tr style="font-weight:bold;background:#f1f5f9">
          <td colspan="6">TỔNG CỘNG (${filteredTaxRows.length} NHÂN SỰ)</td>
          <td style="text-align:right">${formatMoney(taxTotals.gross)}</td>
          <td style="text-align:right">${formatMoney(taxTotals.bh)}</td>
          <td style="text-align:right">${formatMoney(taxTotals.deduction)}</td>
          <td style="text-align:right">${formatMoney(taxTotals.tnct)}</td>
          <td style="text-align:right">${formatMoney(taxTotals.tax)}</td>
        </tr>
      `;
    } else {
      if (filteredBankRows.length === 0) {
        showToast('error', 'Không có dữ liệu lệnh chi ngân hàng để xuất Excel!');
        return;
      }
      const pLabel = selectedPeriod || reportData.selectedBankPeriod || selectedYear;
      title = `BẢNG KÊ ỦY NHIỆM CHI LƯƠNG NGÂN HÀNG - KỲ ${pLabel}`;
      fileName = `Lenh_chi_ngan_hang_${pLabel}.xls`;
      headers = ['STT', 'Mã NV', 'Người thụ hưởng', 'Phòng ban', 'Ngân hàng', 'Số tài khoản', 'Số tiền chi trả (VNĐ)', 'Trạng thái', 'Nội dung chuyển tiền'];
      rowsHtml = filteredBankRows.map((b, idx) => `
        <tr>
          <td style="text-align:center">${idx + 1}</td>
          <td>${b.employeeCode}</td>
          <td>${b.fullName}</td>
          <td>${b.departmentName}</td>
          <td>${b.bankName}</td>
          <td style="mso-number-format:'\\@'">${b.bankAccountNumber}</td>
          <td style="text-align:right">${formatMoney(b.amount)}</td>
          <td>${b.paymentStatus}</td>
          <td>${b.note}</td>
        </tr>
      `).join('');
      footerHtml = `
        <tr style="font-weight:bold;background:#f1f5f9">
          <td colspan="6">TỔNG CỘNG TIỀN CHI LƯƠNG</td>
          <td style="text-align:right">${formatMoney(totalBankAmount)}</td>
          <td colspan="2"></td>
        </tr>
      `;
    }

    const html = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta http-equiv="content-type" content="application/vnd.ms-excel; charset=UTF-8">
        <style>
          body { font-family: 'Times New Roman', Arial, sans-serif; font-size: 13px; }
          h2 { text-align: center; color: #0f766e; margin-bottom: 4px; }
          p.sub { text-align: center; color: #475569; margin-top: 0; }
          table { border-collapse: collapse; width: 100%; }
          th, td { border: 1px solid #334155; padding: 6px 8px; }
          th { background: #0f766e; color: #ffffff; font-weight: bold; text-align: center; }
        </style>
      </head>
      <body>
        <h2>${title}</h2>
        <p class="sub">Ngày xuất báo cáo: ${new Date().toLocaleDateString('vi-VN')} · Đơn vị tính: VNĐ</p>
        <table>
          <thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>${footerHtml}</tfoot>
        </table>
      </body>
      </html>
    `;

    const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('success', `Đã xuất tệp Excel "${fileName}" thành công!`);
  };

  const exportToPdf = () => {
    let title = '';
    let subtitle = '';
    let headers = [];
    let rowsHtml = '';
    let footerHtml = '';

    if (activeTab === 'monthly') {
      const list = reportData.monthlyReport || [];
      if (list.length === 0) {
        showToast('error', 'Không có dữ liệu chi phí lương để xuất PDF!');
        return;
      }
      title = `BÁO CÁO TỔNG HỢP CHI PHÍ LƯƠNG, BẢO HIỂM & THUẾ TNCN NĂM ${selectedYear}`;
      subtitle = `Tổng hợp theo từng kỳ lương · Đơn vị tính: VNĐ`;
      headers = ['Kỳ lương', 'Trạng thái', 'Số NV', 'Tổng Gross', 'TN tính thuế', 'BH NLĐ', 'BH + KPCĐ DN', 'Thuế TNCN', 'Thực lĩnh (Net)', 'Tổng chi phí DN'];
      rowsHtml = list.map((m) => `
        <tr>
          <td><b>${m.periodCode}</b></td>
          <td class="c">${m.isLocked ? 'Đã chốt' : 'Dự thảo'}</td>
          <td class="c">${m.empCount}</td>
          <td class="r">${formatMoney(m.totalGross)}</td>
          <td class="r">${formatMoney(m.totalTaxableIncome)}</td>
          <td class="r">${formatMoney(m.totalBhNld)}</td>
          <td class="r">${formatMoney(m.totalBhDn)}</td>
          <td class="r">${formatMoney(m.totalTax)}</td>
          <td class="r"><b>${formatMoney(m.totalNet)}</b></td>
          <td class="r"><b>${formatMoney(m.totalEmployerCost)}</b></td>
        </tr>
      `).join('');
      const s = reportData.annualSummary;
      footerHtml = `
        <tr>
          <td colspan="3"><b>TỔNG CỘNG NĂM ${selectedYear}</b></td>
          <td class="r"><b>${formatMoney(s.totalGross)}</b></td>
          <td class="r"><b>${formatMoney(s.totalTaxableIncome)}</b></td>
          <td class="r"><b>${formatMoney(s.totalBhNld)}</b></td>
          <td class="r"><b>${formatMoney(s.totalBhDn)}</b></td>
          <td class="r"><b>${formatMoney(s.totalTax)}</b></td>
          <td class="r"><b>${formatMoney(s.totalNet)}</b></td>
          <td class="r"><b>${formatMoney(s.totalEmployerCost)}</b></td>
        </tr>
      `;
    } else if (activeTab === 'tax') {
      if (filteredTaxRows.length === 0) {
        showToast('error', 'Không có dữ liệu quyết toán thuế TNCN để xuất PDF!');
        return;
      }
      title = `BẢNG QUYẾT TOÁN THUẾ THU NHẬP CÁ NHÂN NĂM ${selectedYear}`;
      subtitle = `Biểu thuế lũy tiến từng phần · Tổng số nhân sự: ${filteredTaxRows.length}`;
      headers = ['Mã NV', 'Họ và tên', 'Phòng ban', 'Mã số thuế', 'NPT', 'Số kỳ', 'Tổng Gross', 'BH bắt buộc', 'Giảm trừ GC', 'Thuế đã khấu trừ'];
      rowsHtml = filteredTaxRows.map((r) => `
        <tr>
          <td>${r.employeeCode}</td>
          <td><b>${r.fullName}</b></td>
          <td>${r.departmentName}</td>
          <td>${r.taxCode}</td>
          <td class="c">${r.dependentsCount}</td>
          <td class="c">${r.monthsCount}</td>
          <td class="r">${formatMoney(r.totalGross)}</td>
          <td class="r">${formatMoney(r.totalBh)}</td>
          <td class="r">${formatMoney(r.totalDeduction)}</td>
          <td class="r"><b>${formatMoney(r.totalTax)}</b></td>
        </tr>
      `).join('');
      footerHtml = `
        <tr>
          <td colspan="6"><b>TỔNG CỘNG</b></td>
          <td class="r"><b>${formatMoney(taxTotals.gross)}</b></td>
          <td class="r"><b>${formatMoney(taxTotals.bh)}</b></td>
          <td class="r"><b>${formatMoney(taxTotals.deduction)}</b></td>
          <td class="r"><b>${formatMoney(taxTotals.tax)}</b></td>
        </tr>
      `;
    } else {
      if (filteredBankRows.length === 0) {
        showToast('error', 'Không có dữ liệu lệnh chi ngân hàng để xuất PDF!');
        return;
      }
      const pLabel = selectedPeriod || reportData.selectedBankPeriod || selectedYear;
      title = `BẢNG KÊ ỦY NHIỆM CHI LƯƠNG NGÂN HÀNG - KỲ ${pLabel}`;
      subtitle = `Tổng số người thụ hưởng: ${filteredBankRows.length} · Tổng tiền chi: ${formatVND(totalBankAmount)}`;
      headers = ['STT', 'Mã NV', 'Người thụ hưởng', 'Ngân hàng', 'Số tài khoản', 'Số tiền chi trả', 'Nội dung chuyển tiền'];
      rowsHtml = filteredBankRows.map((b, idx) => `
        <tr>
          <td class="c">${idx + 1}</td>
          <td>${b.employeeCode}</td>
          <td><b>${b.fullName}</b></td>
          <td>${b.bankName}</td>
          <td>${b.bankAccountNumber}</td>
          <td class="r"><b>${formatMoney(b.amount)}</b></td>
          <td>${b.note}</td>
        </tr>
      `).join('');
      footerHtml = `
        <tr>
          <td colspan="5"><b>TỔNG CỘNG TIỀN CHI LƯƠNG</b></td>
          <td class="r"><b>${formatVND(totalBankAmount)}</b></td>
          <td></td>
        </tr>
      `;
    }

    const win = window.open('', '_blank', 'width=1100,height=780');
    if (!win) {
      window.print();
      return;
    }

    win.document.write(`
      <!DOCTYPE html>
      <html lang="vi">
      <head>
        <meta charset="UTF-8">
        <title>${title}</title>
        <style>
          @page { size: A4 landscape; margin: 14mm; }
          body { font-family: 'Times New Roman', serif; color: #0f172a; margin: 0; padding: 16px; font-size: 12.5px; }
          .org-header { display: flex; justify-content: space-between; margin-bottom: 16px; border-bottom: 2px solid #0f766e; padding-bottom: 10px; }
          .org-left { font-weight: bold; font-size: 13px; line-height: 1.5; }
          .org-right { text-align: right; font-size: 12px; color: #475569; }
          h1 { text-align: center; font-size: 17px; margin: 10px 0 4px; color: #0f172a; }
          .subtitle { text-align: center; font-style: italic; color: #475569; margin-bottom: 14px; }
          table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
          th, td { border: 1px solid #475569; padding: 6px 8px; }
          th { background: #f1f5f9; font-weight: bold; text-align: center; font-size: 11.5px; }
          tfoot td { background: #f8fafc; }
          .r { text-align: right; }
          .c { text-align: center; }
          .signatures { display: flex; justify-content: space-around; margin-top: 28px; text-align: center; }
          .sig-box { width: 220px; }
          .sig-title { font-weight: bold; margin-bottom: 56px; }
          .sig-note { font-style: italic; font-size: 11.5px; color: #475569; }
        </style>
      </head>
      <body>
        <div class="org-header">
          <div class="org-left">
            HỆ THỐNG QUẢN TRỊ NHÂN SỰ ENTERPRISE HRM<br/>
            PHÒNG TÀI CHÍNH - KẾ TOÁN
          </div>
          <div class="org-right">
            Mẫu báo cáo chuẩn HRM<br/>
            Ngày lập: ${new Date().toLocaleDateString('vi-VN')}
          </div>
        </div>
        <h1>${title}</h1>
        <div class="subtitle">${subtitle}</div>
        <table>
          <thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>${footerHtml}</tfoot>
        </table>
        <div class="signatures">
          <div class="sig-box">
            <div class="sig-title">NGƯỜI LẬP BIỂU</div>
            <div class="sig-note">(Ký và ghi rõ họ tên)</div>
          </div>
          <div class="sig-box">
            <div class="sig-title">KẾ TOÁN TRƯỞNG</div>
            <div class="sig-note">(Ký và ghi rõ họ tên)</div>
          </div>
          <div class="sig-box">
            <div class="sig-title">GIÁM ĐỐC DUYỆT CHI</div>
            <div class="sig-note">(Ký, đóng dấu và ghi rõ họ tên)</div>
          </div>
        </div>
        <script>
          window.onload = function() {
            setTimeout(function() { window.print(); }, 250);
          };
        </script>
      </body>
      </html>
    `);
    win.document.close();
  };

  const summary = reportData.annualSummary || {};
  const yearPeriods = (reportData.periods || []).filter((p) => p.PeriodCode?.startsWith(`${selectedYear}-`));

  return (
    <div className="payroll-reports-container">
      <div className="ph">
        <div>
          <h1>Xuất báo cáo chi phí lương, thuế TNCN & Ngân hàng</h1>
          <p>Tổng hợp quỹ lương doanh nghiệp, quyết toán thuế thu nhập cá nhân và ủy nhiệm chi ngân hàng từ dữ liệu thực tế</p>
        </div>
        <div className="ph-tools">
          <label className="mp">
            <span>Năm:</span>
            <select
              className="inp"
              style={{ border: 0, padding: 0 }}
              value={selectedYear}
              onChange={(e) => {
                setSelectedYear(e.target.value);
                setSelectedPeriod('');
              }}
            >
              {(reportData.availableYears || ['2026', '2025']).map((y) => (
                <option key={y} value={y}>Năm {y}</option>
              ))}
            </select>
          </label>
          <button className="btn" onClick={() => loadReports()} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} />
            <span>Làm mới</span>
          </button>
          <button className="pr-btn-excel" onClick={exportToExcel}>
            <FileSpreadsheet size={15} />
            <span>Xuất Excel</span>
          </button>
          <button className="pr-btn-pdf" onClick={exportToPdf}>
            <FileText size={15} />
            <span>Xuất PDF</span>
          </button>
        </div>
      </div>

      {toast && (
        <div className={`pr-toast ${toast.type}`}>
          {toast.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
          <span>{toast.message}</span>
        </div>
      )}

      <div className="pr-kpi-grid">
        <div className="pr-kpi-card">
          <span className="pr-kpi-label">Tổng quỹ lương (Gross) {selectedYear}</span>
          <span className="pr-kpi-value">{formatVND(summary.totalGross)}</span>
          <span className="pr-kpi-sub">Tổng chi phí DN: {formatVND(summary.totalEmployerCost)}</span>
        </div>
        <div className="pr-kpi-card">
          <span className="pr-kpi-label">Tổng Bảo hiểm trích nộp</span>
          <span className="pr-kpi-value" style={{ color: '#7c3aed' }}>
            {formatVND((summary.totalBhNld || 0) + (summary.totalBhDn || 0))}
          </span>
          <span className="pr-kpi-sub">
            NLĐ: {formatMoney(summary.totalBhNld)} · DN: {formatMoney(summary.totalBhDn)}
          </span>
        </div>
        <div className="pr-kpi-card">
          <span className="pr-kpi-label">Tổng Thuế TNCN khấu trừ</span>
          <span className="pr-kpi-value" style={{ color: '#d97706' }}>{formatVND(summary.totalTax)}</span>
          <span className="pr-kpi-sub">TN tính thuế: {formatVND(summary.totalTaxableIncome)}</span>
        </div>
        <div className="pr-kpi-card">
          <span className="pr-kpi-label">Tổng Thực lĩnh chi trả (Net)</span>
          <span className="pr-kpi-value" style={{ color: '#0f766e' }}>{formatVND(summary.totalNet)}</span>
          <span className="pr-kpi-sub">{(reportData.monthlyReport || []).length} kỳ lương đã lưu năm {selectedYear}</span>
        </div>
      </div>

      <div className="attendance-tabs-header">
        <button
          className={`attendance-tab-btn ${activeTab === 'monthly' ? 'active' : ''}`}
          onClick={() => setActiveTab('monthly')}
        >
          <Percent size={16} />
          <span>Chi phí lương & Thuế theo tháng ({selectedYear})</span>
        </button>
        <button
          className={`attendance-tab-btn ${activeTab === 'tax' ? 'active' : ''}`}
          onClick={() => setActiveTab('tax')}
        >
          <Building2 size={16} />
          <span>Quyết toán thuế TNCN theo nhân viên</span>
        </button>
        <button
          className={`attendance-tab-btn ${activeTab === 'bank' ? 'active' : ''}`}
          onClick={() => setActiveTab('bank')}
        >
          <CreditCard size={16} />
          <span>Lệnh chuyển khoản ngân hàng (Payout)</span>
        </button>
      </div>

      <div className="pr-filter-bar">
        <div className="pr-filter-left">
          {activeTab !== 'monthly' && (
            <div className="pr-search-box">
              <Search size={15} />
              <input
                type="text"
                placeholder={activeTab === 'tax' ? 'Tìm theo mã NV, họ tên, MST, phòng ban...' : 'Tìm theo mã NV, họ tên, ngân hàng, số TK...'}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
          )}

          <select
            className="pr-select"
            value={selectedDept}
            onChange={(e) => setSelectedDept(e.target.value)}
          >
            <option value="all">Tất cả phòng ban</option>
            {(reportData.departments || []).map((d) => (
              <option key={d.DepartmentId} value={d.DepartmentId}>{d.DepartmentName}</option>
            ))}
          </select>

          {activeTab === 'bank' && (
            <select
              className="pr-select"
              value={selectedPeriod || reportData.selectedBankPeriod || ''}
              onChange={(e) => handlePeriodChange(e.target.value)}
            >
              {(yearPeriods.length > 0 ? yearPeriods : reportData.periods || []).map((p) => (
                <option key={p.PeriodCode} value={p.PeriodCode}>
                  Kỳ {p.PeriodCode} ({p.IsLocked ? 'Đã chốt' : 'Dự thảo'})
                </option>
              ))}
            </select>
          )}
        </div>
        <span className="sub">
          {loading ? 'Đang tải dữ liệu...' : `Dữ liệu năm ${selectedYear}`}
        </span>
      </div>

      {activeTab === 'monthly' && (
        <div className="card">
          <div className="card-h">
            <h3>Bảng tổng hợp chi phí lương, trích nộp BH & Thuế TNCN năm {selectedYear}</h3>
          </div>
          <div className="card-b" style={{ padding: 0, overflowX: 'auto' }}>
            {(reportData.monthlyReport || []).length === 0 ? (
              <div className="pr-empty">
                Chưa có kỳ lương nào được lưu trong năm {selectedYear}. Vui lòng tính toán và lưu bảng lương tại phân hệ Bảng thanh toán lương.
              </div>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>KỲ LƯƠNG</th>
                    <th className="c">TRẠNG THÁI</th>
                    <th className="c">SỐ NV</th>
                    <th className="r">TỔNG GROSS</th>
                    <th className="r">TN TÍNH THUẾ</th>
                    <th className="r">BH NLĐ ({reportData.rates?.nldRate || 10.5}%)</th>
                    <th className="r">BH + KPCĐ DN ({reportData.rates?.dnRate || 23.5}%)</th>
                    <th className="r">THUẾ TNCN</th>
                    <th className="r">THỰC LĨNH (NET)</th>
                    <th className="r">TỔNG CHI PHÍ DN</th>
                  </tr>
                </thead>
                <tbody>
                  {(reportData.monthlyReport || []).map((m) => (
                    <tr key={m.periodCode}>
                      <td><b>{m.periodCode}</b></td>
                      <td className="c">
                        <span className={m.isLocked ? 'pr-badge-locked' : 'pr-badge-draft'}>
                          {m.isLocked ? 'Đã chốt' : 'Dự thảo'}
                        </span>
                      </td>
                      <td className="c">{m.empCount}</td>
                      <td className="r">{formatMoney(m.totalGross)}</td>
                      <td className="r">{formatMoney(m.totalTaxableIncome)}</td>
                      <td className="r" style={{ color: '#7c3aed' }}>{formatMoney(m.totalBhNld)}</td>
                      <td className="r" style={{ color: '#0369a1' }}>{formatMoney(m.totalBhDn)}</td>
                      <td className="r" style={{ color: '#d97706', fontWeight: 600 }}>{formatMoney(m.totalTax)}</td>
                      <td className="r" style={{ color: '#0f766e', fontWeight: 700 }}>{formatMoney(m.totalNet)}</td>
                      <td className="r" style={{ fontWeight: 700 }}>{formatMoney(m.totalEmployerCost)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan="3">TỔNG CỘNG NĂM {selectedYear}</td>
                    <td className="r">{formatMoney(summary.totalGross)}</td>
                    <td className="r">{formatMoney(summary.totalTaxableIncome)}</td>
                    <td className="r">{formatMoney(summary.totalBhNld)}</td>
                    <td className="r">{formatMoney(summary.totalBhDn)}</td>
                    <td className="r">{formatMoney(summary.totalTax)}</td>
                    <td className="r">{formatMoney(summary.totalNet)}</td>
                    <td className="r">{formatMoney(summary.totalEmployerCost)}</td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        </div>
      )}

      {activeTab === 'tax' && (
        <div className="card">
          <div className="card-h">
            <h3>Quyết toán thuế TNCN theo từng nhân sự · Năm {selectedYear}</h3>
            <span className="sub">Tổng số: <strong>{filteredTaxRows.length}</strong> nhân sự</span>
          </div>
          <div className="card-b" style={{ padding: 0, overflowX: 'auto' }}>
            {filteredTaxRows.length === 0 ? (
              <div className="pr-empty">Không có dữ liệu quyết toán thuế TNCN phù hợp.</div>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>MÃ NV</th>
                    <th>HỌ VÀ TÊN</th>
                    <th>PHÒNG BAN</th>
                    <th>MÃ SỐ THUẾ</th>
                    <th className="c">NPT</th>
                    <th className="c">SỐ KỲ</th>
                    <th className="r">TỔNG GROSS</th>
                    <th className="r">BH BẮT BUỘC</th>
                    <th className="r">GIẢM TRỪ GIA CẢNH</th>
                    <th className="r">TN TÍNH THUẾ</th>
                    <th className="r">THUẾ ĐÃ KHẤU TRỪ</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTaxRows.map((row) => (
                    <tr key={row.employeeCode}>
                      <td><code>{row.employeeCode}</code></td>
                      <td><b>{row.fullName}</b></td>
                      <td>{row.departmentName}</td>
                      <td>{row.taxCode}</td>
                      <td className="c">{row.dependentsCount}</td>
                      <td className="c">{row.monthsCount}</td>
                      <td className="r">{formatMoney(row.totalGross)}</td>
                      <td className="r">{formatMoney(row.totalBh)}</td>
                      <td className="r">{formatMoney(row.totalDeduction)}</td>
                      <td className="r">{formatMoney(row.totalTaxableIncome)}</td>
                      <td className="r" style={{ color: '#d97706', fontWeight: 700 }}>
                        {formatMoney(row.totalTax)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan="6">TỔNG CỘNG ({filteredTaxRows.length} NHÂN SỰ)</td>
                    <td className="r">{formatMoney(taxTotals.gross)}</td>
                    <td className="r">{formatMoney(taxTotals.bh)}</td>
                    <td className="r">{formatMoney(taxTotals.deduction)}</td>
                    <td className="r">{formatMoney(taxTotals.tnct)}</td>
                    <td className="r">{formatMoney(taxTotals.tax)}</td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        </div>
      )}

      {activeTab === 'bank' && (
        <div className="card">
          <div className="card-h">
            <h3>Bảng kê ủy nhiệm chi lương ngân hàng · Kỳ {selectedPeriod || reportData.selectedBankPeriod || selectedYear}</h3>
            <span className="sub">Tổng lệnh chi: <strong>{formatVND(totalBankAmount)}</strong></span>
          </div>
          <div className="card-b" style={{ padding: 0, overflowX: 'auto' }}>
            {filteredBankRows.length === 0 ? (
              <div className="pr-empty">Chưa có dữ liệu chi trả ngân hàng cho kỳ lương này.</div>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="c">STT</th>
                    <th>MÃ NV</th>
                    <th>NGƯỜI THỤ HƯỞNG</th>
                    <th>PHÒNG BAN</th>
                    <th>NGÂN HÀNG</th>
                    <th>SỐ TÀI KHOẢN</th>
                    <th className="r">SỐ TIỀN CHI TRẢ</th>
                    <th className="c">TRẠNG THÁI</th>
                    <th>NỘI DUNG CHUYỂN TIỀN</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBankRows.map((b, idx) => (
                    <tr key={b.employeeCode}>
                      <td className="c">{idx + 1}</td>
                      <td><code>{b.employeeCode}</code></td>
                      <td><b>{b.fullName}</b></td>
                      <td>{b.departmentName}</td>
                      <td>{b.bankName}</td>
                      <td><strong>{b.bankAccountNumber}</strong></td>
                      <td className="r" style={{ color: '#0f766e', fontWeight: 800 }}>
                        {formatVND(b.amount)}
                      </td>
                      <td className="c">
                        <span className={b.paymentStatus === 'Đã chốt' ? 'pr-badge-locked' : 'pr-badge-draft'}>
                          {b.paymentStatus}
                        </span>
                      </td>
                      <td>{b.note}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan="6">TỔNG CỘNG TIỀN CHI LƯƠNG</td>
                    <td className="r" style={{ color: '#0f766e', fontWeight: 800, fontSize: '14px' }}>
                      {formatVND(totalBankAmount)}
                    </td>
                    <td colSpan="2"></td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
