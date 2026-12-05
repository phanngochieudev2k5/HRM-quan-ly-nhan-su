import { useEffect, useState } from 'react';
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  Printer,
  RotateCcw,
  Search,
  Users,
} from 'lucide-react';
import ApiClient from '../../../services/ApiClient';
import '../../../styles/roles/hr/HrReportsView.css';

const reportTabs = [
  { id: 'turnover', label: 'Biến động nhân sự' },
  { id: 'tenure', label: 'Thâm niên nhân sự' },
  { id: 'overview', label: 'Danh sách chi tiết' },
];

const emptyReport = {
  kpis: {},
  departmentMovements: [],
  monthlyMovements: [],
  tenureBuckets: [],
  employees: [],
  pagination: { total: 0, page: 1, pageSize: 20, totalPages: 1 },
};

const getToday = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const getInitialFilters = () => ({
  fromDate: `${getToday().slice(0, 4)}-01-01`,
  toDate: getToday(),
  departmentId: 'all',
  positionId: 'all',
  workStatus: 'all',
  search: '',
});

const numberFormat = new Intl.NumberFormat('vi-VN');
const formatNumber = (value) => numberFormat.format(Number(value) || 0);

function getQuickRange(range) {
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();
  let start;
  if (range === 'month') {
    start = new Date(year, month, 1);
  } else if (range === 'quarter') {
    start = new Date(year, Math.floor(month / 3) * 3, 1);
  } else {
    start = new Date(year, 0, 1);
  }
  const toDate = getToday();
  return {
    fromDate: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-01`,
    toDate,
  };
}

function makeQuery(filters, reportType, page, tenureBucket) {
  const query = new URLSearchParams({
    reportType,
    fromDate: filters.fromDate,
    toDate: filters.toDate,
    departmentId: filters.departmentId,
    positionId: filters.positionId,
    workStatus: filters.workStatus,
    search: filters.search,
    page: String(page),
    pageSize: '20',
  });
  if (tenureBucket) query.set('tenureBucket', tenureBucket);
  return query.toString();
}

function Stat({ label, value, detail, icon: Icon }) {
  return (
    <article className="hr-report-stat">
      <div className="hr-report-stat-icon"><Icon size={19} /></div>
      <div className="hr-report-stat-copy">
        <span>{label}</span>
        <strong>{value}</strong>
        {detail && <small>{detail}</small>}
      </div>
    </article>
  );
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export default function HrReportsView() {
  const [filters, setFilters] = useState(getInitialFilters);
  const [appliedFilters, setAppliedFilters] = useState(getInitialFilters);
  const [reportType, setReportType] = useState('turnover');
  const [tenureBucket, setTenureBucket] = useState('');
  const [report, setReport] = useState(emptyReport);
  const [page, setPage] = useState(1);
  const [departments, setDepartments] = useState([]);
  const [positions, setPositions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    ApiClient.get(`/hr/reports/summary?${makeQuery(appliedFilters, reportType, page, tenureBucket)}`)
      .then((response) => {
        if (active) setReport(response.data || emptyReport);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || 'Không thể tải báo cáo nhân sự.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [appliedFilters, reportType, page, tenureBucket]);

  useEffect(() => {
    let active = true;
    Promise.all([
      ApiClient.get('/hr/departments'),
      ApiClient.get('/hr/positions'),
    ]).then(([departmentResponse, positionResponse]) => {
      if (!active) return;
      setDepartments(departmentResponse.data || []);
      setPositions(positionResponse.data || []);
    }).catch((requestError) => {
      if (active) setError(requestError.message || 'Không thể tải danh sách bộ lọc.');
    });
    return () => { active = false; };
  }, []);

  const applyFilters = (event) => {
    event.preventDefault();
    setTenureBucket('');
    setPage(1);
    setAppliedFilters({ ...filters });
  };

  const resetFilters = () => {
    const reset = getInitialFilters();
    setFilters(reset);
    setAppliedFilters(reset);
    setTenureBucket('');
    setPage(1);
  };

  const changeTab = (nextType) => {
    setReportType(nextType);
    setTenureBucket('');
    setPage(1);
  };

  const changePage = (nextPage) => setPage(nextPage);

  const exportReport = async (format) => {
    setExporting(format);
    setError('');
    try {
      const query = new URLSearchParams(makeQuery(appliedFilters, reportType, 1, tenureBucket));
      query.set('format', format);
      const blob = await ApiClient.getBlob(`/hr/reports/export?${query.toString()}`);
      downloadBlob(blob, `bao-cao-nhan-su-${reportType}-${appliedFilters.toDate}.${format}`);
    } catch (exportError) {
      setError(exportError.message || 'Không thể xuất báo cáo.');
    } finally {
      setExporting('');
    }
  };

  const selectQuickRange = (event) => {
    if (!event.target.value) return;
    setFilters((current) => ({ ...current, ...getQuickRange(event.target.value) }));
    event.target.value = '';
  };

  const activeEmployees = report.kpis.activeCount || report.kpis.closingHeadcount || 0;
  const maxMonthly = Math.max(
    1,
    ...report.monthlyMovements.map((item) => Number(item.newHires) || 0),
    ...report.monthlyMovements.map((item) => Number(item.terminations) || 0),
  );
  const maxTenure = Math.max(1, ...report.tenureBuckets.map((item) => Number(item.count) || 0));

  return (
    <main className="hr-reports-container">
      <header className="hr-report-header">
        <div>
          <h1>Báo cáo Nhân sự tổng hợp</h1>
          <p>Tra cứu biến động, thâm niên và danh sách nhân sự theo bộ lọc.</p>
        </div>
        <div className="hr-report-actions">
          <button type="button" className="hr-report-button" onClick={() => exportReport('xlsx')} disabled={Boolean(exporting)}>
            <FileSpreadsheet size={16} />
            {exporting === 'xlsx' ? 'Đang xuất...' : 'Xuất Excel (.xlsx)'}
          </button>
          <button type="button" className="hr-report-button" onClick={() => exportReport('csv')} disabled={Boolean(exporting)}>
            <Download size={16} />
            {exporting === 'csv' ? 'Đang xuất...' : 'Xuất CSV'}
          </button>
          <button type="button" className="hr-report-button hr-report-button-primary" onClick={() => window.print()}>
            <Printer size={16} />
            In / Lưu PDF
          </button>
        </div>
      </header>

      <nav className="hr-report-tabs" aria-label="Loại báo cáo">
        {reportTabs.map((tab) => (
          <button
            type="button"
            key={tab.id}
            className={reportType === tab.id ? 'active' : ''}
            aria-pressed={reportType === tab.id}
            onClick={() => changeTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <form className="hr-report-filter" onSubmit={applyFilters}>
        <label>
          <span>Từ ngày</span>
          <input
            type="date"
            value={filters.fromDate}
            max={filters.toDate}
            onChange={(event) => setFilters({ ...filters, fromDate: event.target.value })}
          />
        </label>
        <label>
          <span>Đến ngày</span>
          <input
            type="date"
            value={filters.toDate}
            min={filters.fromDate}
            max={getToday()}
            onChange={(event) => setFilters({ ...filters, toDate: event.target.value })}
          />
        </label>
        <label>
          <span>Chọn nhanh</span>
          <select defaultValue="" onChange={selectQuickRange}>
            <option value="">Khoảng thời gian</option>
            <option value="month">Tháng này</option>
            <option value="quarter">Quý này</option>
            <option value="year">Năm nay</option>
          </select>
        </label>
        <label>
          <span>Phòng ban</span>
          <select value={filters.departmentId} onChange={(event) => setFilters({ ...filters, departmentId: event.target.value })}>
            <option value="all">Tất cả phòng ban</option>
            {departments.map((department) => (
              <option key={department.DepartmentId} value={department.DepartmentId}>{department.DepartmentName}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Chức vụ</span>
          <select value={filters.positionId} onChange={(event) => setFilters({ ...filters, positionId: event.target.value })}>
            <option value="all">Tất cả chức vụ</option>
            {positions.map((position) => (
              <option key={position.PositionId} value={position.PositionId}>{position.PositionName}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Trạng thái nhân sự</span>
          <select value={filters.workStatus} onChange={(event) => setFilters({ ...filters, workStatus: event.target.value })}>
            <option value="all">Tất cả trạng thái</option>
            <option value="active">Đang làm việc</option>
            <option value="terminated">Đã nghỉ việc</option>
          </select>
        </label>
        <label className="hr-report-search">
          <span>Tìm kiếm (Mã / Tên)</span>
          <div>
            <Search size={16} />
            <input
              type="search"
              placeholder="Nhập mã hoặc tên nhân viên"
              value={filters.search}
              onChange={(event) => setFilters({ ...filters, search: event.target.value })}
            />
          </div>
        </label>
        <div className="hr-report-filter-actions">
          <button type="submit" className="hr-report-button hr-report-button-primary">Áp dụng lọc</button>
          <button type="button" className="hr-report-button" onClick={resetFilters}>
            <RotateCcw size={15} /> Đặt lại
          </button>
        </div>
      </form>

      {error && <div className="hr-report-error" role="alert">{error}</div>}

      {reportType === 'turnover' && (
        <section className="hr-report-kpis" aria-label="Chỉ số biến động">
          <Stat label="Đầu kỳ" value={formatNumber(report.kpis.openingHeadcount)} detail="Nhân sự trước kỳ báo cáo" icon={Users} />
          <Stat label="Tuyển mới" value={formatNumber(report.kpis.newHires)} detail="Trong khoảng thời gian chọn" icon={Users} />
          <Stat label="Nghỉ việc" value={formatNumber(report.kpis.terminations)} detail="Trong khoảng thời gian chọn" icon={Users} />
          <Stat label="Cuối kỳ" value={formatNumber(report.kpis.closingHeadcount)} detail="Nhân sự tại cuối kỳ" icon={Users} />
          <Stat label="Tỷ lệ nghỉ việc" value={`${Number(report.kpis.turnoverRate || 0).toFixed(1)}%`} detail="Nghỉ việc / nhân sự bình quân" icon={BarChart3} />
        </section>
      )}

      {reportType === 'tenure' && (
        <section className="hr-report-kpis" aria-label="Chỉ số thâm niên">
          <Stat label="Thâm niên trung bình" value={`${Number(report.kpis.averageTenureYears || 0).toFixed(1)} năm`} detail="Nhân sự tại mốc báo cáo" icon={Users} />
          <Stat label="Thâm niên từ 3 năm" value={formatNumber(report.kpis.longTenureCount)} detail="Đang làm việc tại mốc báo cáo" icon={Users} />
          <Stat label="Nhân sự mới dưới 6 tháng" value={`${Number(report.kpis.newEmployeeShare || 0).toFixed(1)}%`} detail={`${formatNumber(report.tenureBuckets.find((bucket) => bucket.key === 'lt6')?.count)} người`} icon={BarChart3} />
        </section>
      )}

      {reportType === 'turnover' && (
        <section className="hr-report-panels">
          <article className="hr-report-panel">
            <div className="hr-report-panel-heading">
              <div><h2>Biến động theo thời gian</h2><p>Tuyển mới và nghỉ việc theo tháng</p></div>
              <span className="hr-report-legend"><i className="new-hire" /> Tuyển mới <i className="termination" /> Nghỉ việc</span>
            </div>
            <div className="hr-report-month-chart">
              {report.monthlyMovements.map((month) => {
                const hires = Number(month.newHires) || 0;
                const exits = Number(month.terminations) || 0;
                return (
                  <div className="hr-report-month" key={month.month}>
                    <div className="hr-report-bars" title={`${month.month}: ${hires} tuyển mới, ${exits} nghỉ việc`}>
                        <i className="new-hire" style={{ height: `${(hires / maxMonthly) * 100}%` }} />
                        <i className="termination" style={{ height: `${(exits / maxMonthly) * 100}%` }} />
                    </div>
                    <span>{month.month}</span>
                  </div>
                );
              })}
              {!report.monthlyMovements.length && <p className="hr-report-muted">Chưa có dữ liệu biến động trong kỳ.</p>}
            </div>
          </article>
          <article className="hr-report-panel">
            <div className="hr-report-panel-heading">
              <div><h2>Biến động theo phòng ban</h2><p>Chỉ tiêu trong khoảng thời gian chọn</p></div>
            </div>
            <div className="hr-report-table-wrap">
              <table className="hr-report-table">
                <thead><tr><th>Phòng ban</th><th>Tuyển mới</th><th>Nghỉ việc</th><th>Cuối kỳ</th></tr></thead>
                <tbody>
                  {report.departmentMovements.map((department) => (
                    <tr key={department.departmentId || department.departmentName}>
                      <td>{department.departmentName}</td>
                      <td>{formatNumber(department.newHires)}</td>
                      <td>{formatNumber(department.terminations)}</td>
                      <td>{formatNumber(department.closingHeadcount)}</td>
                    </tr>
                  ))}
                  {!report.departmentMovements.length && <tr><td colSpan="4" className="hr-report-empty-cell">Không có dữ liệu.</td></tr>}
                </tbody>
              </table>
            </div>
          </article>
        </section>
      )}

      {reportType === 'tenure' && (
        <section className="hr-report-panel hr-report-tenure-panel">
          <div className="hr-report-panel-heading">
            <div><h2>Phân bổ thâm niên</h2><p>{formatNumber(activeEmployees)} nhân sự đang làm việc tại mốc báo cáo</p></div>
            {tenureBucket && (
              <button type="button" className="hr-report-clear-bucket" onClick={() => setTenureBucket('')}>
                Bỏ lọc nhóm thâm niên
              </button>
            )}
          </div>
          <div className="hr-report-tenure-chart">
            {report.tenureBuckets.map((bucket) => (
              <button
                type="button"
                key={bucket.key}
                className={`hr-report-tenure-item ${tenureBucket === bucket.key ? 'selected' : ''}`}
                onClick={() => {
                  setTenureBucket(tenureBucket === bucket.key ? '' : bucket.key);
                  setPage(1);
                }}
              >
                <span className="hr-report-tenure-count">{formatNumber(bucket.count)} <small>({Number(bucket.percentage || 0).toFixed(1)}%)</small></span>
                <span className="hr-report-tenure-track">
                  <i style={{ width: `${(Number(bucket.count || 0) / maxTenure) * 100}%` }} />
                </span>
                <span>{bucket.label}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="hr-report-panel hr-report-data-panel">
        <div className="hr-report-panel-heading">
          <div>
            <h2>{reportType === 'turnover' ? 'Đối chiếu nhân sự' : reportType === 'tenure' ? 'Danh sách nhân sự theo thâm niên' : 'Danh sách nhân sự chi tiết'}</h2>
            <p>{formatNumber(report.pagination.total)} nhân sự phù hợp với bộ lọc</p>
          </div>
        </div>
        {loading ? (
          <div className="hr-report-loading" role="status">Đang tải dữ liệu báo cáo...</div>
        ) : (
          <>
            <div className="hr-report-table-wrap">
              <table className="hr-report-table">
                <thead>
                  <tr>
                    <th>Mã nhân viên</th>
                    <th>Họ và tên</th>
                    <th>Phòng ban</th>
                    <th>Chức vụ</th>
                    <th>Ngày vào làm</th>
                    <th>Thâm niên</th>
                    <th>Trạng thái nhân sự</th>
                    <th>Trạng thái hợp đồng</th>
                  </tr>
                </thead>
                <tbody>
                  {report.employees.map((employee) => (
                    <tr key={employee.employeeId}>
                      <td className="hr-report-code">{employee.employeeCode || '—'}</td>
                      <td>{employee.fullName || '—'}</td>
                      <td>{employee.departmentName || '—'}</td>
                      <td>{employee.positionName || '—'}</td>
                      <td>{employee.hireDate || '—'}</td>
                      <td>{Number(employee.tenureYears || 0).toFixed(1)} năm</td>
                      <td><span className="hr-report-status">{employee.workStatus || '—'}</span></td>
                      <td>{employee.contractStatus || 'Chưa có hợp đồng'}</td>
                    </tr>
                  ))}
                  {!report.employees.length && (
                    <tr><td colSpan="8" className="hr-report-empty-cell">Không có nhân sự phù hợp với bộ lọc.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {report.pagination.totalPages > 1 && (
              <div className="hr-report-pagination">
                <span>Trang {report.pagination.page} / {report.pagination.totalPages}</span>
                <div>
                  <button type="button" disabled={report.pagination.page <= 1 || loading} onClick={() => changePage(report.pagination.page - 1)}>Trước</button>
                  <button type="button" disabled={report.pagination.page >= report.pagination.totalPages || loading} onClick={() => changePage(report.pagination.page + 1)}>Sau</button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
