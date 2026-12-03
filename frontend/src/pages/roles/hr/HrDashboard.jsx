import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight, ArrowRight, ArrowUpRight, BriefcaseBusiness, Building2,
  CalendarDays, Clock3, FileClock, RefreshCw, TrendingUp,
  UserPlus, Users, UserRoundX, Workflow
} from 'lucide-react';
import HrService from '../../../services/HrService';
import '../../../styles/roles/hr/HrDashboard.css';

const numberFormat = new Intl.NumberFormat('vi-VN');
const dateFormat = new Intl.DateTimeFormat('vi-VN');
const chartColors = ['#38bdf8', '#10b981', '#f59e0b', '#6366f1', '#f43f5e', '#14b8a6'];

const formatNumber = (value) => numberFormat.format(Number(value) || 0);
const formatDate = (value) => {
  if (!value) return 'Chưa xác định';
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? 'Chưa xác định' : dateFormat.format(date);
};

function EmptyState({ children = 'Chưa có dữ liệu trong kỳ này.' }) {
  return <div className="hrd-empty">{children}</div>;
}

function Skeleton({ className = '' }) {
  return <div className={`hrd-skeleton ${className}`} aria-hidden="true" />;
}

function TrendChart({ data }) {
  if (!data.length) return <EmptyState />;
  const width = 720;
  const height = 230;
  const padding = { top: 20, right: 20, bottom: 34, left: 34 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const maxValue = Math.max(1, ...data.flatMap((item) => [
    Number(item.joined) || 0,
    Number(item.resigned) || 0,
    Number(item.total) || 0
  ]));
  const x = (index) => padding.left + (data.length === 1 ? plotWidth / 2 : index * plotWidth / (data.length - 1));
  const y = (value) => padding.top + plotHeight - (Number(value || 0) / maxValue) * plotHeight;
  const barWidth = Math.min(24, plotWidth / data.length / 4);
  const totalLine = data.map((item, index) => `${x(index)},${y(item.total)}`).join(' ');

  return (
    <div className="hrd-chart-wrap">
      <div className="hrd-chart-legend">
        <span><i className="hrd-dot hrd-dot-joined" /> Tuyển mới</span>
        <span><i className="hrd-dot hrd-dot-resigned" /> Nghỉ việc</span>
        <span><i className="hrd-dot hrd-dot-total" /> Quy mô</span>
      </div>
      <svg className="hrd-trend-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Biến động nhân sự sáu tháng gần nhất">
        {[0, 1, 2, 3].map((step) => {
          const gridY = padding.top + (plotHeight * step) / 3;
          return (
            <g key={step}>
              <line x1={padding.left} x2={width - padding.right} y1={gridY} y2={gridY} className="hrd-grid-line" />
              <text x={padding.left - 8} y={gridY + 4} textAnchor="end" className="hrd-axis-label">
                {formatNumber(Math.round(maxValue * (3 - step) / 3))}
              </text>
            </g>
          );
        })}
        {data.map((item, index) => (
          <g key={item.month || index}>
            <rect
              x={x(index) - barWidth - 2}
              y={y(item.joined)}
              width={barWidth}
              height={Math.max(1, padding.top + plotHeight - y(item.joined))}
              rx="3"
              className="hrd-bar-joined"
            >
              <title>{`${item.label}: tuyển mới ${formatNumber(item.joined)}`}</title>
            </rect>
            <rect
              x={x(index) + 2}
              y={y(item.resigned)}
              width={barWidth}
              height={Math.max(1, padding.top + plotHeight - y(item.resigned))}
              rx="3"
              className="hrd-bar-resigned"
            >
              <title>{`${item.label}: nghỉ việc ${formatNumber(item.resigned)}`}</title>
            </rect>
            <text x={x(index)} y={height - 10} textAnchor="middle" className="hrd-axis-label">
              {String(item.label || item.month).slice(5)}
            </text>
          </g>
        ))}
        <polyline points={totalLine} className="hrd-total-line" />
        {data.map((item, index) => (
          <circle key={`total-${item.month || index}`} cx={x(index)} cy={y(item.total)} r="4" className="hrd-total-point">
            <title>{`${item.label}: quy mô ${formatNumber(item.total)}`}</title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

function BreakdownList({ items, valueKey, nameKey, total }) {
  if (!items.length) return <EmptyState />;
  const maximum = Math.max(...items.map((item) => Number(item[valueKey]) || 0), 1);
  return (
    <div className="hrd-breakdown-list">
      {items.map((item, index) => {
        const value = Number(item[valueKey]) || 0;
        const percent = total ? (value / total) * 100 : 0;
        return (
          <div className="hrd-breakdown-row" key={item[nameKey]}>
            <div className="hrd-breakdown-heading">
              <span className="hrd-breakdown-name">
                <i style={{ backgroundColor: chartColors[index % chartColors.length] }} />
                {item[nameKey]}
              </span>
              <strong>{formatNumber(value)} <small>{total ? `${percent.toFixed(1)}%` : ''}</small></strong>
            </div>
            <div className="hrd-progress-track" role="progressbar" aria-valuenow={value} aria-valuemax={maximum}>
              <span
                style={{
                  width: `${Math.min((value / maximum) * 100, 100)}%`,
                  backgroundColor: chartColors[index % chartColors.length]
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function HrDashboard({ onNavigate }) {
  const initialDate = new Date();
  const [month, setMonth] = useState(`${initialDate.getFullYear()}-${String(initialDate.getMonth() + 1).padStart(2, '0')}`);
  const [departmentId, setDepartmentId] = useState('all');
  const [departments, setDepartments] = useState([]);
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [year, selectedMonth] = month.split('-').map(Number);
      const data = await HrService.getHrDashboard({
        month: selectedMonth,
        year,
        departmentId
      });
      setDashboard(data);
    } catch (loadError) {
      setError(loadError.message || 'Không thể tải dữ liệu dashboard.');
    } finally {
      setLoading(false);
    }
  }, [departmentId, month, refreshKey]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    HrService.getDepartments()
      .then((items) => setDepartments(Array.isArray(items) ? items : []))
      .catch(() => setDepartments([]));
  }, []);

  const kpis = dashboard?.kpis || {};
  const activeCount = Number(kpis.totalActiveEmployees) || 0;
  const contractTotal = useMemo(
    () => (dashboard?.contractBreakdown || []).reduce((sum, item) => sum + (Number(item.count) || 0), 0),
    [dashboard?.contractBreakdown]
  );
  const navigate = (module, subModule) => onNavigate?.(module, subModule);

  const cards = [
    {
      title: 'Nhân sự đang làm việc',
      value: kpis.totalActiveEmployees,
      note: `${kpis.delta >= 0 ? '+' : ''}${formatNumber(kpis.delta)} so với đầu kỳ`,
      change: Number(kpis.deltaPercent) || 0,
      icon: Users,
      tone: 'sky'
    },
    {
      title: 'Nhân sự mới trong kỳ',
      value: kpis.newHiresThisMonth,
      note: `${formatNumber(kpis.resignationsThisMonth)} nhân sự nghỉ việc`,
      icon: UserPlus,
      tone: 'emerald'
    },
    {
      title: 'Tỷ lệ nghỉ việc',
      value: `${Number(kpis.turnoverRate || 0).toLocaleString('vi-VN')}%`,
      note: 'Tính theo số nhân sự bình quân',
      icon: UserRoundX,
      tone: 'rose'
    },
    {
      title: 'Vị trí đang tuyển',
      value: kpis.openPositionsCount,
      note: `${formatNumber(kpis.totalActiveCandidates)} ứng viên trong pipeline`,
      icon: BriefcaseBusiness,
      tone: 'indigo'
    },
    {
      title: 'Hợp đồng sắp hết hạn',
      value: kpis.expiringContractsCount,
      note: 'Trong 30 ngày tới',
      icon: FileClock,
      tone: 'amber'
    }
  ];

  return (
    <main className="hrd-page">
      <header className="hrd-header">
        <div>
          <div className="hrd-eyebrow">HR MANAGEMENT · EXECUTIVE OVERVIEW</div>
          <h1>Executive HR Vision &amp; Pipeline nhân sự</h1>
          <p>Tổng quan nhân lực, tuyển dụng và các ưu tiên cần xử lý.</p>
        </div>
        <div className="hrd-filters">
          <label>
            <CalendarDays size={16} />
            <input
              aria-label="Chọn tháng"
              type="month"
              value={month}
              onChange={(event) => setMonth(event.target.value)}
            />
          </label>
          <label>
            <Building2 size={16} />
            <select aria-label="Lọc phòng ban" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
              <option value="all">Tất cả phòng ban</option>
              {departments.map((department) => (
                <option key={department.DepartmentId} value={department.DepartmentId}>{department.DepartmentName}</option>
              ))}
            </select>
          </label>
          <button className="hrd-refresh" type="button" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading}>
            <RefreshCw size={16} className={loading ? 'hrd-spin' : ''} />
            Làm mới dữ liệu
          </button>
        </div>
      </header>

      {error && (
        <div className="hrd-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setRefreshKey((key) => key + 1)}>Thử lại</button>
        </div>
      )}

      <section className="hrd-kpi-grid" aria-label="Chỉ số nhân sự tổng quan">
        {cards.map(({ title, value, note, change, icon: Icon, tone }) => (
          <article className={`hrd-kpi-card hrd-tone-${tone}`} key={title}>
            <div className="hrd-kpi-top">
              <span className="hrd-kpi-icon"><Icon size={20} /></span>
              {change !== undefined && (
                <span className={`hrd-change ${change >= 0 ? 'positive' : 'negative'}`}>
                  {change >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                  {Math.abs(change).toLocaleString('vi-VN')}%
                </span>
              )}
            </div>
            {loading ? <Skeleton className="hrd-kpi-value" /> : <strong className="hrd-kpi-value">{typeof value === 'string' ? value : formatNumber(value)}</strong>}
            <div className="hrd-kpi-title">{title}</div>
            {loading ? <Skeleton className="hrd-kpi-note" /> : <div className="hrd-kpi-note">{note}</div>}
          </article>
        ))}
      </section>

      <section className="hrd-section" aria-labelledby="hrd-pipeline-title">
        <div className="hrd-section-heading">
          <div>
            <span className="hrd-section-icon sky"><Workflow size={18} /></span>
            <div><h2 id="hrd-pipeline-title">Pipeline tuyển dụng</h2><p>Tiến độ ứng viên qua từng vòng tuyển chọn</p></div>
          </div>
          <button className="hrd-link-button" type="button" onClick={() => navigate('hr-recruitment', 'candidates')}>
            Mở tuyển dụng <ArrowRight size={15} />
          </button>
        </div>
        {loading ? (
          <div className="hrd-funnel-skeleton">{[1, 2, 3, 4, 5].map((item) => <Skeleton key={item} />)}</div>
        ) : (dashboard?.funnel || []).length ? (
          <div className="hrd-funnel">
            {dashboard.funnel.map((stage, index) => {
              const maxCount = Math.max(...dashboard.funnel.map((item) => Number(item.count) || 0), 1);
              return (
                <div className="hrd-funnel-stage" key={stage.key}>
                  <div className="hrd-funnel-label">
                    <span>{String(index + 1).padStart(2, '0')} · {stage.stage}</span>
                    <strong>{formatNumber(stage.count)}</strong>
                  </div>
                  <div className="hrd-funnel-track"><span style={{ width: `${(stage.count / maxCount) * 100}%` }} /></div>
                  <small>{index ? `${stage.conversionRate}% chuyển đổi` : '100% hồ sơ đầu vào'}</small>
                </div>
              );
            })}
          </div>
        ) : <EmptyState>Chưa có ứng viên trong quy trình tuyển dụng.</EmptyState>}
        <div className="hrd-table-wrap">
          <div className="hrd-table-title"><h3>Vị trí đang tuyển</h3><span>{formatNumber(dashboard?.openJobs?.length)} vị trí</span></div>
          {loading ? <div className="hrd-table-skeleton"><Skeleton /><Skeleton /><Skeleton /></div> : dashboard?.openJobs?.length ? (
            <table className="hrd-table">
              <thead><tr><th>Vị trí</th><th>Phòng ban</th><th>Chỉ tiêu</th><th>Ứng viên</th><th>Tiến độ tuyển</th><th /></tr></thead>
              <tbody>
                {dashboard.openJobs.map((job) => {
                  const target = Number(job.targetQuantity) || 0;
                  const hired = Number(job.hiredQuantity) || 0;
                  const progress = target ? Math.min((hired / target) * 100, 100) : 0;
                  return (
                    <tr key={job.jobId}>
                      <td><strong>{job.jobTitle}</strong><small>{job.deadline ? `Hạn ${formatDate(job.deadline)}` : 'Không có hạn tuyển'}</small></td>
                      <td>{job.departmentName || 'Chưa phân phòng'}</td>
                      <td>{formatNumber(target)}</td>
                      <td>{formatNumber(job.candidateCount)}</td>
                      <td><div className="hrd-job-progress"><span><i style={{ width: `${progress}%` }} /></span><b>{hired}/{target}</b></div></td>
                      <td><button className="hrd-icon-button" type="button" aria-label={`Xem tuyển dụng ${job.jobTitle}`} onClick={() => navigate('hr-recruitment', 'jobs')}><ArrowRight size={16} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : !loading && <EmptyState>Không có vị trí tuyển dụng đang mở.</EmptyState>}
        </div>
      </section>

      <section className="hrd-analytics-grid" aria-label="Phân tích nhân sự">
        <article className="hrd-section">
          <div className="hrd-section-heading">
            <div><span className="hrd-section-icon indigo"><TrendingUp size={18} /></span><div><h2>Biến động nhân sự</h2><p>6 tháng gần nhất</p></div></div>
          </div>
          {loading ? <Skeleton className="hrd-chart-skeleton" /> : <TrendChart data={dashboard?.headcountTrend || []} />}
        </article>
        <article className="hrd-section">
          <div className="hrd-section-heading">
            <div><span className="hrd-section-icon emerald"><Building2 size={18} /></span><div><h2>Cơ cấu phòng ban</h2><p>{formatNumber(activeCount)} nhân sự đang làm việc</p></div></div>
          </div>
          {loading ? <Skeleton className="hrd-list-skeleton" /> : (
            <BreakdownList items={dashboard?.departmentBreakdown || []} valueKey="employeeCount" nameKey="departmentName" total={activeCount} />
          )}
        </article>
        <article className="hrd-section">
          <div className="hrd-section-heading">
            <div><span className="hrd-section-icon amber"><FileClock size={18} /></span><div><h2>Tình trạng hợp đồng</h2><p>Phân bổ theo trạng thái</p></div></div>
          </div>
          {loading ? <Skeleton className="hrd-list-skeleton" /> : (
            <BreakdownList items={dashboard?.contractBreakdown || []} valueKey="count" nameKey="category" total={contractTotal} />
          )}
        </article>
        <article className="hrd-section">
          <div className="hrd-section-heading">
            <div><span className="hrd-section-icon sky"><Clock3 size={18} /></span><div><h2>Thâm niên nhân sự</h2><p>Phân bổ theo thời gian công tác</p></div></div>
          </div>
          {loading ? <Skeleton className="hrd-list-skeleton" /> : (
            <BreakdownList items={dashboard?.tenureBreakdown || []} valueKey="count" nameKey="category" total={activeCount} />
          )}
        </article>
        <article className="hrd-section">
          <div className="hrd-section-heading">
            <div><span className="hrd-section-icon indigo"><Users size={18} /></span><div><h2>Cơ cấu giới tính</h2><p>Phân bổ trên nhân sự hiện tại</p></div></div>
          </div>
          {loading ? <Skeleton className="hrd-list-skeleton" /> : (
            <BreakdownList items={dashboard?.genderBreakdown || []} valueKey="count" nameKey="gender" total={activeCount} />
          )}
        </article>
      </section>

      <section className="hrd-section hrd-action-section">
        <div className="hrd-section-heading">
          <div><span className="hrd-section-icon rose"><Clock3 size={18} /></span><div><h2>Trung tâm cảnh báo &amp; việc cần xử lý</h2><p>Ưu tiên xử lý các mục sắp đến hạn và đang chờ duyệt</p></div></div>
        </div>
        <div className="hrd-action-grid">
          <div className="hrd-action-panel">
            <div className="hrd-action-title"><h3>Hợp đồng sắp hết hạn</h3><span>{formatNumber(dashboard?.expiringContracts?.length)} hợp đồng</span></div>
            {loading ? <div className="hrd-action-skeleton"><Skeleton /><Skeleton /></div> : dashboard?.expiringContracts?.length ? (
              <div className="hrd-action-list">
                {dashboard.expiringContracts.map((contract) => (
                  <div className="hrd-contract-row" key={contract.contractId}>
                    <div className="hrd-avatar">{(contract.employeeName || 'N').trim().slice(-1)}</div>
                    <div className="hrd-action-info">
                      <strong>{contract.employeeName}</strong>
                      <span>{contract.employeeCode} · {contract.departmentName || 'Chưa phân phòng'}</span>
                    </div>
                    <div className="hrd-deadline">
                      <strong>{formatDate(contract.endDate)}</strong>
                      <span className={Number(contract.daysRemaining) <= 7 ? 'urgent' : ''}>
                        {Number(contract.daysRemaining) === 0 ? 'Hết hạn hôm nay' : `Còn ${formatNumber(contract.daysRemaining)} ngày`}
                      </span>
                    </div>
                  </div>
                ))}
                <button className="hrd-link-button" type="button" onClick={() => navigate('hr-employees', 'contracts')}>Quản lý hợp đồng <ArrowRight size={15} /></button>
              </div>
            ) : <EmptyState>Không có hợp đồng sắp hết hạn.</EmptyState>}
          </div>
          <div className="hrd-action-panel">
            <div className="hrd-action-title"><h3>Chờ duyệt &amp; Onboarding</h3><span>{formatNumber(dashboard?.actions?.length)} việc cần xử lý</span></div>
            {loading ? <div className="hrd-action-skeleton"><Skeleton /><Skeleton /><Skeleton /></div> : dashboard?.actions?.length ? (
              <div className="hrd-action-list">
                {dashboard.actions.map((action) => (
                  <div className="hrd-pending-row" key={`${action.actionType}-${action.itemId}`}>
                    <span className={`hrd-action-type ${action.actionType}`}>
                      {action.actionType === 'leave' ? <CalendarDays size={16} /> : action.actionType === 'recruitment' ? <BriefcaseBusiness size={16} /> : <UserPlus size={16} />}
                    </span>
                    <div className="hrd-action-info">
                      <strong>{action.title}</strong>
                      <span>{action.detail} · {action.departmentName || 'Chưa phân phòng'}</span>
                    </div>
                    <button
                      className="hrd-icon-button"
                      type="button"
                      aria-label={`Mở ${action.title}`}
                      onClick={() => action.actionType === 'recruitment'
                        ? navigate('hr-recruitment', 'jobs')
                        : action.actionType === 'onboarding'
                          ? navigate('hr-employees', 'onboarding')
                          : navigate('hr-leave')}
                    >
                      <ArrowRight size={16} />
                    </button>
                  </div>
                ))}
              </div>
            ) : <EmptyState>Không có đơn chờ duyệt hoặc onboarding cần theo dõi.</EmptyState>}
          </div>
        </div>
      </section>
    </main>
  );
}
