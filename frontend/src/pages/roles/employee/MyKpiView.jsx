import React, { useState, useEffect, useCallback } from 'react';
import {
  Award, RefreshCw, Calendar, CheckCircle2, User, TrendingUp, AlertCircle
} from 'lucide-react';
import PageHeader from '../../../components/common/PageHeader';
import EmptyState from '../../../components/common/EmptyState';
import KpiService from '../../../services/KpiService';
import '../../../styles/roles/manager/TeamPerformanceKpi.css';

const getGradeLabel = (rank) => {
  switch (rank) {
    case 'A':
      return 'Xuất sắc (A)';
    case 'B+':
      return 'Tốt (B+)';
    case 'B':
      return 'Khá (B)';
    case 'C':
      return 'Trung bình (C)';
    case 'D':
      return 'Cần cải thiện (D)';
    default:
      return rank || '---';
  }
};

export default function MyKpiView() {
  const [loading, setLoading] = useState(true);
  const [employee, setEmployee] = useState(null);
  const [history, setHistory] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');

  const loadMyKpi = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMsg('');
      const data = await KpiService.getMyEvaluations();
      setEmployee(data?.employee || null);
      setHistory(Array.isArray(data?.history) ? data.history : []);
    } catch (err) {
      setErrorMsg(err.message || 'Không thể tải kết quả đánh giá KPI cá nhân.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMyKpi();
  }, [loadMyKpi]);

  const latest = history[0] || null;
  const avgScore =
    history.length > 0
      ? Math.round((history.reduce((s, h) => s + (Number(h.ScoreTotal) || 0), 0) / history.length) * 10) / 10
      : 0;

  return (
    <div className="team-kpi-container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <PageHeader
          breadcrumb="Không gian cá nhân / Đánh giá KPI"
          title="Kết quả Đánh giá Hiệu suất (KPI) của tôi"
          subtitle="Theo dõi điểm số theo từng tiêu chí, xếp loại định kỳ và góp ý phát triển từ Trưởng bộ phận"
        />
        <button type="button" className="btn" onClick={loadMyKpi} disabled={loading} style={{ marginTop: '6px' }}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} />
          <span>Làm mới</span>
        </button>
      </div>

      {errorMsg && (
        <div
          className="badge b-red"
          style={{ padding: '10px 14px', borderRadius: '8px', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}
        >
          <AlertCircle size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Thẻ KPI tổng quan cá nhân */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '12px',
          marginBottom: '16px'
        }}
      >
        <div className="card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ background: '#f0fdfa', color: '#0f766e', padding: '10px', borderRadius: '10px' }}>
            <Calendar size={20} />
          </div>
          <div>
            <div style={{ fontSize: '18px', fontWeight: 800, color: '#0f172a' }}>
              {latest ? latest.PeriodCode : 'Chưa có'}
            </div>
            <div style={{ fontSize: '12px', color: '#64748b' }}>Kỳ đánh giá gần nhất</div>
          </div>
        </div>

        <div className="card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ background: '#ecfdf5', color: '#059669', padding: '10px', borderRadius: '10px' }}>
            <Award size={20} />
          </div>
          <div>
            <div style={{ fontSize: '18px', fontWeight: 800, color: '#0f172a' }}>
              {latest ? `${latest.ScoreTotal} / 100` : '--'}
            </div>
            <div style={{ fontSize: '12px', color: '#64748b' }}>Điểm kỳ gần nhất</div>
          </div>
        </div>

        <div className="card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ background: '#eff6ff', color: '#2563eb', padding: '10px', borderRadius: '10px' }}>
            <CheckCircle2 size={20} />
          </div>
          <div>
            <div style={{ fontSize: '18px', fontWeight: 800, color: '#0f172a' }}>
              {latest ? getGradeLabel(latest.GradeRank) : '--'}
            </div>
            <div style={{ fontSize: '12px', color: '#64748b' }}>Xếp loại gần nhất</div>
          </div>
        </div>

        <div className="card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ background: '#fffbeb', color: '#d97706', padding: '10px', borderRadius: '10px' }}>
            <TrendingUp size={20} />
          </div>
          <div>
            <div style={{ fontSize: '18px', fontWeight: 800, color: '#0f172a' }}>
              {history.length > 0 ? `${avgScore}đ (${history.length} kỳ)` : '0 kỳ'}
            </div>
            <div style={{ fontSize: '12px', color: '#64748b' }}>Trung bình tích lũy</div>
          </div>
        </div>
      </div>

      {/* Danh sách chi tiết các kỳ đã được đánh giá */}
      {loading ? (
        <div className="card" style={{ textAlign: 'center', padding: '48px', color: '#64748b' }}>
          <RefreshCw size={24} className="spin" style={{ marginBottom: '10px', color: '#0f766e' }} />
          <div>Đang tải kết quả đánh giá hiệu suất KPI từ CSDL...</div>
        </div>
      ) : history.length === 0 ? (
        <div className="card" style={{ padding: '24px' }}>
          <EmptyState
            title="Chưa có kết quả đánh giá KPI nào"
            description={
              employee
                ? `Hồ sơ của bạn (${employee.FullName} - ${employee.EmployeeCode}) hiện chưa có kỳ đánh giá nào được Trưởng bộ phận ghi nhận.`
                : 'Tài khoản của bạn chưa có dữ liệu đánh giá KPI trong hệ thống.'
            }
            icon={Award}
          />
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {history.map((item) => (
            <div key={item.KpiId} className="card" style={{ padding: '20px 22px' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px',
                  paddingBottom: '14px',
                  borderBottom: '1px solid #e2e8f0',
                  marginBottom: '14px'
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span className="badge b-blue" style={{ fontSize: '13px', fontWeight: 700, padding: '4px 10px' }}>
                      Kỳ đánh giá: {item.PeriodCode}
                    </span>
                    <span style={{ fontSize: '12.5px', color: '#64748b', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <User size={13} />
                      Người đánh giá: <strong>{item.EvaluatorName || 'Trưởng bộ phận'}</strong> · {item.EvaluatedAt}
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span className="kpi-score-badge" style={{ fontSize: '14px', padding: '5px 12px' }}>
                    {item.ScoreTotal} / 100 điểm
                  </span>
                  <span className="badge b-green" style={{ fontSize: '12.5px', padding: '5px 10px' }}>
                    {getGradeLabel(item.GradeRank)}
                  </span>
                </div>
              </div>

              {item.CriteriaDetails?.length > 0 && (
                <div style={{ marginBottom: '14px' }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#334155', marginBottom: '8px', textTransform: 'uppercase' }}>
                    Chi tiết điểm theo từng tiêu chí
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
                    {item.CriteriaDetails.map((d, idx) => (
                      <div
                        key={idx}
                        style={{
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderRadius: '8px',
                          padding: '10px 12px'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                          <span style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a' }}>
                            {d.CriterionName} <span style={{ color: '#64748b', fontWeight: 500 }}>({d.WeightPercent}%)</span>
                          </span>
                          <strong style={{ color: '#0f766e', fontSize: '13.5px' }}>{d.Score}/100</strong>
                        </div>
                        <div style={{ height: '6px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                          <div
                            style={{
                              width: `${Math.min(100, Math.max(0, Number(d.Score) || 0))}%`,
                              height: '100%',
                              background: Number(d.Score) >= 80 ? '#0f766e' : Number(d.Score) >= 65 ? '#2563eb' : '#f59e0b',
                              borderRadius: '999px'
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(item.AchievementNote || item.ImprovementNote) && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px' }}>
                  {item.AchievementNote && (
                    <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '10px 14px', fontSize: '13px' }}>
                      <div style={{ fontWeight: 700, color: '#15803d', marginBottom: '4px' }}>Thành tích nổi bật</div>
                      <div style={{ color: '#1e293b' }}>{item.AchievementNote}</div>
                    </div>
                  )}
                  {item.ImprovementNote && (
                    <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '10px 14px', fontSize: '13px' }}>
                      <div style={{ fontWeight: 700, color: '#b45309', marginBottom: '4px' }}>Điểm cần cải thiện / Định hướng</div>
                      <div style={{ color: '#1e293b' }}>{item.ImprovementNote}</div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
