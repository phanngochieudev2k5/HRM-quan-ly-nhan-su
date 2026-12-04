import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Edit3, Settings, History, Search, RefreshCw, Plus, Trash2,
  Award, Users, CheckCircle2, Clock, AlertTriangle, X, Save
} from 'lucide-react';
import PageHeader from '../../../components/common/PageHeader';
import StatusBadge from '../../../components/common/StatusBadge';
import KpiService from '../../../services/KpiService';
import '../../../styles/roles/manager/TeamPerformanceKpi.css';
import '../../../styles/roles/finance/PayrollModalOverlay.css';

const PERIOD_OPTIONS = [
  'Q4/2026',
  'Q3/2026',
  'Q2/2026',
  'Q1/2026',
  '2026-12',
  '2026-11',
  '2026-10'
];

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

const getRankFromScore = (score) => {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B+';
  if (score >= 65) return 'B';
  if (score >= 50) return 'C';
  return 'D';
};

export default function TeamPerformanceKpiDynamic() {
  const [period, setPeriod] = useState('Q4/2026');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [criteria, setCriteria] = useState([]);
  const [members, setMembers] = useState([]);
  const [stats, setStats] = useState({
    totalMembers: 0,
    evaluatedCount: 0,
    pendingCount: 0,
    avgScore: 0
  });

  const [toast, setToast] = useState(null);
  const showToast = (type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  };

  // Modal chấm điểm KPI
  const [assessTarget, setAssessTarget] = useState(null);
  const [assessScores, setAssessScores] = useState([]);
  const [achievementNote, setAchievementNote] = useState('');
  const [improvementNote, setImprovementNote] = useState('');

  // Modal cấu hình bộ tiêu chí
  const [isCriteriaModalOpen, setIsCriteriaModalOpen] = useState(false);
  const [criteriaDraft, setCriteriaDraft] = useState([]);

  // Modal lịch sử đánh giá
  const [historyModal, setHistoryModal] = useState({
    isOpen: false,
    loading: false,
    employee: null,
    history: []
  });

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const res = await KpiService.getTeamEvaluations({ period, search: searchTerm });
      if (res) {
        setCriteria(res.criteria || []);
        setMembers(res.members || []);
        if (res.stats) setStats(res.stats);
      }
    } catch (err) {
      showToast('error', err.message || 'Không thể tải dữ liệu đánh giá KPI nhóm!');
    } finally {
      setLoading(false);
    }
  }, [period, searchTerm]);

  useEffect(() => {
    loadData();
  }, [period]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    loadData();
  };

  const handleOpenAssess = (member) => {
    setAssessTarget(member);
    const existingDetails = member.CriteriaDetails || [];
    const mapped = criteria.map((c) => {
      const matched = existingDetails.find(
        (d) => d.CriterionName && d.CriterionName.toLowerCase() === c.name.toLowerCase()
      );
      return {
        id: c.id,
        name: c.name,
        weight: Number(c.weight) || 0,
        description: c.description || '',
        score: matched ? Number(matched.Score) : 85
      };
    });
    setAssessScores(mapped);
    setAchievementNote(member.AchievementNote || '');
    setImprovementNote(member.ImprovementNote || '');
  };

  const liveWeightedScore = useMemo(() => {
    if (!assessScores.length) return 0;
    const totalWeight = assessScores.reduce((s, c) => s + (Number(c.weight) || 0), 0);
    const sum = assessScores.reduce(
      (s, c) => s + ((Number(c.score) || 0) * (Number(c.weight) || 0)) / (totalWeight || 100),
      0
    );
    return Math.round(sum * 10) / 10;
  }, [assessScores]);

  const handleSaveAssessment = async (e) => {
    e.preventDefault();
    if (!assessTarget) return;
    try {
      setSaving(true);
      await KpiService.saveEvaluation({
        employeeId: assessTarget.EmployeeId,
        periodCode: period,
        criteriaScores: assessScores,
        achievementNote,
        improvementNote
      });
      setAssessTarget(null);
      await loadData();
      showToast('success', `Đã lưu kết quả đánh giá KPI kỳ ${period} cho ${assessTarget.FullName}!`);
    } catch (err) {
      showToast('error', err.message || 'Lỗi khi lưu đánh giá KPI!');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenCriteriaModal = () => {
    setCriteriaDraft(criteria.map((c) => ({ ...c })));
    setIsCriteriaModalOpen(true);
  };

  const totalDraftWeight = useMemo(
    () => criteriaDraft.reduce((s, c) => s + (Number(c.weight) || 0), 0),
    [criteriaDraft]
  );

  const handleSaveCriteria = async (e) => {
    e.preventDefault();
    if (Math.round(totalDraftWeight * 100) / 100 !== 100) {
      showToast('error', `Tổng trọng số phải bằng 100% (hiện tại: ${totalDraftWeight}%)!`);
      return;
    }
    try {
      setSaving(true);
      const saved = await KpiService.saveCriteria(criteriaDraft);
      setCriteria(saved || criteriaDraft);
      setIsCriteriaModalOpen(false);
      await loadData();
      showToast('success', 'Đã lưu bộ tiêu chí & trọng số đánh giá KPI vào CSDL!');
    } catch (err) {
      showToast('error', err.message || 'Không thể lưu bộ tiêu chí!');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenHistory = async (member) => {
    setHistoryModal({
      isOpen: true,
      loading: true,
      employee: member,
      history: []
    });
    try {
      const data = await KpiService.getEmployeeHistory(member.EmployeeId);
      setHistoryModal({
        isOpen: true,
        loading: false,
        employee: data?.employee || member,
        history: data?.history || []
      });
    } catch (err) {
      showToast('error', err.message || 'Lỗi tải lịch sử đánh giá KPI!');
      setHistoryModal((prev) => ({ ...prev, loading: false }));
    }
  };

  return (
    <div className="team-kpi-container">
      {toast && (
        <div
          className={`badge ${toast.type === 'success' ? 'b-green' : 'b-red'}`}
          style={{
            padding: '10px 16px',
            fontSize: '13px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            borderRadius: '8px',
            marginBottom: '12px'
          }}
        >
          {toast.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{toast.message}</span>
        </div>
      )}

      <PageHeader
        breadcrumb="Quản lý Nhóm / KPI"
        title="Đánh giá Hiệu suất & KPI Nhân sự"
        subtitle="Cấu hình bộ tiêu chí trọng số, chấm điểm theo kỳ và lưu trữ lịch sử đánh giá hiệu suất nhóm vào CSDL"
      />

      {/* KPI Tổng quan nhóm */}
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
            <Users size={20} />
          </div>
          <div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>{stats.totalMembers}</div>
            <div style={{ fontSize: '12px', color: '#64748b' }}>Nhân sự thuộc nhóm</div>
          </div>
        </div>

        <div className="card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ background: '#ecfdf5', color: '#059669', padding: '10px', borderRadius: '10px' }}>
            <CheckCircle2 size={20} />
          </div>
          <div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>{stats.evaluatedCount}</div>
            <div style={{ fontSize: '12px', color: '#64748b' }}>Đã hoàn thành đánh giá</div>
          </div>
        </div>

        <div className="card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ background: '#fffbeb', color: '#d97706', padding: '10px', borderRadius: '10px' }}>
            <Clock size={20} />
          </div>
          <div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>{stats.pendingCount}</div>
            <div style={{ fontSize: '12px', color: '#64748b' }}>Chưa đánh giá kỳ {period}</div>
          </div>
        </div>

        <div className="card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ background: '#eff6ff', color: '#2563eb', padding: '10px', borderRadius: '10px' }}>
            <Award size={20} />
          </div>
          <div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>
              {stats.avgScore} <span style={{ fontSize: '12px', fontWeight: 500, color: '#64748b' }}>/ 100</span>
            </div>
            <div style={{ fontSize: '12px', color: '#64748b' }}>Điểm KPI trung bình nhóm</div>
          </div>
        </div>
      </div>

      {/* Thanh bộ lọc & công cụ */}
      <div
        className="card"
        style={{
          padding: '12px 16px',
          marginBottom: '14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600 }}>
            <span>Kỳ đánh giá:</span>
            <select
              className="inp"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            >
              {PERIOD_OPTIONS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </label>

          <form onSubmit={handleSearchSubmit} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <div className="search" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Search size={15} color="#64748b" />
              <input
                className="inp"
                placeholder="Tìm mã NV, họ tên, vị trí..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <button type="submit" className="btn sm">
              Tìm
            </button>
          </form>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={loadData} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} />
            <span>Làm mới</span>
          </button>
          <button type="button" className="btn pri" onClick={handleOpenCriteriaModal}>
            <Settings size={15} />
            <span>Cấu hình bộ tiêu chí ({criteria.length})</span>
          </button>
        </div>
      </div>

      {/* Bảng danh sách đánh giá nhân viên */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Mã NV</th>
                <th>Họ tên</th>
                <th>Phòng ban / Vị trí</th>
                <th>Kỳ đánh giá</th>
                <th>Điểm tổng kết</th>
                <th>Xếp loại</th>
                <th>Trạng thái</th>
                <th style={{ textAlign: 'right' }}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="8" style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
                    <RefreshCw size={18} className="spin" style={{ verticalAlign: 'middle', marginRight: '8px' }} />
                    Đang tải danh sách nhân sự &amp; kết quả KPI từ SQL Server...
                  </td>
                </tr>
              ) : members.length === 0 ? (
                <tr>
                  <td colSpan="8" style={{ textAlign: 'center', padding: '40px', color: '#94a3b8' }}>
                    Không có nhân sự nào thuộc phạm vi quản lý trong kỳ {period}.
                  </td>
                </tr>
              ) : (
                members.map((item) => (
                  <tr key={item.EmployeeId}>
                    <td style={{ fontWeight: 700, color: 'var(--muted)', fontFamily: 'monospace' }}>
                      {item.EmployeeCode}
                    </td>
                    <td style={{ fontWeight: 700, color: 'var(--ink)' }}>{item.FullName}</td>
                    <td style={{ fontSize: '12.5px', color: 'var(--muted)' }}>
                      <div>{item.PositionName || 'Nhân viên'}</div>
                      <div style={{ fontSize: '11.5px', opacity: 0.8 }}>{item.DepartmentName || ''}</div>
                    </td>
                    <td style={{ fontSize: '12.5px', fontWeight: 600 }}>{period}</td>
                    <td>
                      {item.ScoreTotal !== null ? (
                        <span className="kpi-score-badge">{item.ScoreTotal} / 100</span>
                      ) : (
                        <span style={{ color: '#94a3b8', fontSize: '12.5px' }}>Chưa chấm</span>
                      )}
                    </td>
                    <td>
                      <span
                        className="kpi-rating-tag"
                        style={{
                          color:
                            item.GradeRank === 'A'
                              ? '#10b981'
                              : item.GradeRank === 'B+'
                              ? '#0f766e'
                              : item.GradeRank === 'B'
                              ? '#2563eb'
                              : '#f59e0b'
                        }}
                      >
                        {getGradeLabel(item.GradeRank)}
                      </span>
                    </td>
                    <td>
                      <StatusBadge
                        status={item.KpiId ? 'APPROVED' : 'PENDING'}
                        text={item.Status}
                      />
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '6px' }}>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => handleOpenHistory(item)}
                          title="Xem lịch sử đánh giá các kỳ của nhân viên này"
                        >
                          <History size={13} />
                          <span>Lịch sử</span>
                        </button>
                        <button
                          type="button"
                          className="btn sm pri"
                          onClick={() => handleOpenAssess(item)}
                        >
                          <Edit3 size={13} />
                          <span>{item.KpiId ? 'Chấm lại' : 'Chấm điểm'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal 1: Chấm điểm KPI theo từng tiêu chí & trọng số */}
      {assessTarget && (
        <div className="payslip-modal-overlay" onClick={() => setAssessTarget(null)}>
          <div className="payslip-modal" style={{ maxWidth: '680px' }} onClick={(e) => e.stopPropagation()}>
            <div className="payslip-modal-header">
              <h2>
                Chấm điểm KPI: {assessTarget.FullName} ({assessTarget.EmployeeCode}) — {period}
              </h2>
              <button className="btn-close-modal" onClick={() => setAssessTarget(null)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveAssessment}>
              <div className="payslip-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '16px 20px' }}>
                {assessScores.map((c, idx) => {
                  const weightedPart = Math.round((((Number(c.score) || 0) * (Number(c.weight) || 0)) / 100) * 10) / 10;
                  return (
                    <div
                      key={c.id || idx}
                      style={{
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        borderRadius: '8px',
                        padding: '10px 14px'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontWeight: 700, fontSize: '13.5px', color: '#0f172a', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                            <span>{idx + 1}. {c.name}</span>
                            <span className="badge b-blue" style={{ fontSize: '11px' }}>
                              Trọng số {c.weight}%
                            </span>
                            <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#0f766e' }}>
                              (+{weightedPart}đ)
                            </span>
                          </div>
                          {c.description && (
                            <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>{c.description}</div>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            className="inp"
                            style={{ width: '68px', textAlign: 'center', fontWeight: 700 }}
                            value={c.score}
                            onChange={(e) => {
                              const val = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                              setAssessScores((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, score: val } : item))
                              );
                            }}
                          />
                          <span style={{ fontSize: '12px', color: '#64748b' }}>/ 100</span>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        style={{ width: '100%', accentColor: '#0f766e', cursor: 'pointer' }}
                        value={c.score}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setAssessScores((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, score: val } : item))
                          );
                        }}
                      />
                    </div>
                  );
                })}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginTop: '2px' }}>
                  <div>
                    <label style={{ fontSize: '12.5px', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                      Điểm nổi bật / Thành tích đạt được
                    </label>
                    <textarea
                      rows="2"
                      className="inp"
                      style={{ width: '100%', resize: 'vertical' }}
                      placeholder="Ghi nhận kết quả tốt trong kỳ..."
                      value={achievementNote}
                      onChange={(e) => setAchievementNote(e.target.value)}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '12.5px', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                      Điểm cần cải thiện / Định hướng
                    </label>
                    <textarea
                      rows="2"
                      className="inp"
                      style={{ width: '100%', resize: 'vertical' }}
                      placeholder="Góp ý cải thiện cho kỳ tiếp theo..."
                      value={improvementNote}
                      onChange={(e) => setImprovementNote(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div
                style={{
                  background: '#f0fdfa',
                  borderTop: '1px solid #99f6e4',
                  padding: '10px 20px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <div>
                  <div style={{ fontSize: '11.5px', color: '#0f766e', fontWeight: 700, textTransform: 'uppercase' }}>
                    Điểm tổng hợp theo trọng số
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a', marginTop: '1px' }}>
                    Xếp loại dự kiến: <span style={{ color: '#0f766e' }}>{getGradeLabel(getRankFromScore(liveWeightedScore))}</span>
                  </div>
                </div>
                <div style={{ fontSize: '24px', fontWeight: 800, color: '#0f766e' }}>
                  {liveWeightedScore} <span style={{ fontSize: '13px', fontWeight: 500, color: '#64748b' }}>/ 100</span>
                </div>
              </div>

              <div className="payslip-modal-footer">
                <button type="button" className="btn" onClick={() => setAssessTarget(null)}>
                  Hủy
                </button>
                <button type="submit" className="btn pri" disabled={saving}>
                  <Save size={15} />
                  <span>{saving ? 'Đang lưu...' : 'Lưu đánh giá vào CSDL'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Cấu hình Bộ tiêu chí & Trọng số */}
      {isCriteriaModalOpen && (
        <div className="payslip-modal-overlay" onClick={() => setIsCriteriaModalOpen(false)}>
          <div className="payslip-modal" style={{ maxWidth: '720px' }} onClick={(e) => e.stopPropagation()}>
            <div className="payslip-modal-header">
              <h2>
                <Settings size={18} color="#0f766e" style={{ verticalAlign: 'middle', marginRight: '8px' }} />
                Cấu hình Bộ tiêu chí &amp; Trọng số Đánh giá KPI
              </h2>
              <button className="btn-close-modal" onClick={() => setIsCriteriaModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveCriteria}>
              <div className="payslip-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {criteriaDraft.map((c, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 100px 36px',
                      gap: '8px',
                      alignItems: 'center',
                      background: '#f8fafc',
                      padding: '10px',
                      borderRadius: '8px',
                      border: '1px solid #e2e8f0'
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <input
                        type="text"
                        className="inp"
                        placeholder="Tên tiêu chí đánh giá..."
                        value={c.name}
                        required
                        onChange={(e) =>
                          setCriteriaDraft((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item))
                          )
                        }
                      />
                      <input
                        type="text"
                        className="inp"
                        style={{ fontSize: '12px' }}
                        placeholder="Mô tả tiêu chí (không bắt buộc)..."
                        value={c.description || ''}
                        onChange={(e) =>
                          setCriteriaDraft((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, description: e.target.value } : item))
                          )
                        }
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '11px', color: '#64748b', display: 'block' }}>Trọng số (%)</label>
                      <input
                        type="number"
                        min="1"
                        max="100"
                        className="inp"
                        style={{ width: '100%', fontWeight: 700 }}
                        value={c.weight}
                        required
                        onChange={(e) =>
                          setCriteriaDraft((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, weight: Number(e.target.value) } : item))
                          )
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className="btn-icon"
                      style={{ color: '#dc2626' }}
                      disabled={criteriaDraft.length <= 1}
                      onClick={() => setCriteriaDraft((prev) => prev.filter((_, i) => i !== idx))}
                      title="Xóa tiêu chí"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px' }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      setCriteriaDraft((prev) => [
                        ...prev,
                        { id: Date.now(), name: '', weight: 0, description: '' }
                      ])
                    }
                  >
                    <Plus size={15} />
                    <span>Thêm tiêu chí mới</span>
                  </button>

                  <div
                    className={`badge ${Math.round(totalDraftWeight * 100) / 100 === 100 ? 'b-green' : 'b-red'}`}
                    style={{ fontSize: '13px', padding: '6px 12px' }}
                  >
                    Tổng trọng số: <strong>{totalDraftWeight}% / 100%</strong>
                  </div>
                </div>
              </div>

              <div className="payslip-modal-footer">
                <button type="button" className="btn" onClick={() => setIsCriteriaModalOpen(false)}>
                  Hủy
                </button>
                <button
                  type="submit"
                  className="btn pri"
                  disabled={saving || Math.round(totalDraftWeight * 100) / 100 !== 100}
                >
                  <Save size={15} />
                  <span>Lưu cấu hình bộ tiêu chí</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Lịch sử đánh giá KPI theo nhân viên */}
      {historyModal.isOpen && (
        <div
          className="payslip-modal-overlay"
          onClick={() => setHistoryModal((prev) => ({ ...prev, isOpen: false }))}
        >
          <div className="payslip-modal" style={{ maxWidth: '760px' }} onClick={(e) => e.stopPropagation()}>
            <div className="payslip-modal-header">
              <h2>
                <History size={18} color="#0f766e" style={{ verticalAlign: 'middle', marginRight: '8px' }} />
                Lịch sử Đánh giá KPI — {historyModal.employee?.FullName} ({historyModal.employee?.EmployeeCode})
              </h2>
              <button
                className="btn-close-modal"
                onClick={() => setHistoryModal((prev) => ({ ...prev, isOpen: false }))}
              >
                <X size={18} />
              </button>
            </div>

            <div className="payslip-modal-body">
              {historyModal.loading ? (
                <div style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
                  <RefreshCw size={22} className="spin" style={{ marginBottom: '8px' }} />
                  <div>Đang tải lịch sử đánh giá KPI...</div>
                </div>
              ) : historyModal.history.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px', color: '#94a3b8' }}>
                  Nhân viên này chưa có dữ liệu đánh giá KPI nào trong hệ thống.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  {historyModal.history.map((h) => (
                    <div
                      key={h.KpiId}
                      style={{
                        border: '1px solid #e2e8f0',
                        borderRadius: '10px',
                        padding: '14px 16px',
                        background: '#f8fafc'
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: '8px',
                          marginBottom: '10px'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span className="badge b-blue" style={{ fontWeight: 700 }}>
                            Kỳ {h.PeriodCode}
                          </span>
                          <span style={{ fontSize: '12px', color: '#64748b' }}>
                            Đánh giá bởi: <strong>{h.EvaluatorName || 'Quản lý'}</strong> · {h.EvaluatedAt}
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span className="kpi-score-badge">{h.ScoreTotal} / 100</span>
                          <span className="badge b-green">{getGradeLabel(h.GradeRank)}</span>
                        </div>
                      </div>

                      {h.CriteriaDetails?.length > 0 && (
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                            gap: '8px',
                            marginBottom: '10px'
                          }}
                        >
                          {h.CriteriaDetails.map((d, i) => (
                            <div
                              key={i}
                              style={{
                                background: '#fff',
                                border: '1px solid #e2e8f0',
                                borderRadius: '6px',
                                padding: '6px 10px',
                                fontSize: '12px',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: '6px'
                              }}
                            >
                              <span style={{ color: '#334155' }}>
                                {d.CriterionName} ({d.WeightPercent}%)
                              </span>
                              <strong style={{ color: '#0f766e' }}>{d.Score}đ</strong>
                            </div>
                          ))}
                        </div>
                      )}

                      {(h.AchievementNote || h.ImprovementNote) && (
                        <div style={{ fontSize: '12.5px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {h.AchievementNote && (
                            <div>
                              <strong style={{ color: '#059669' }}>Thành tích:</strong> {h.AchievementNote}
                            </div>
                          )}
                          {h.ImprovementNote && (
                            <div>
                              <strong style={{ color: '#d97706' }}>Cần cải thiện:</strong> {h.ImprovementNote}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="payslip-modal-footer">
              <button
                type="button"
                className="btn pri"
                onClick={() => setHistoryModal((prev) => ({ ...prev, isOpen: false }))}
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
