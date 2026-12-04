import { connectDb, sql } from '../Config/DbConfig.js';

const DEFAULT_CRITERIA = [
  { id: 1, name: 'Tiến độ & Chất lượng hoàn thành công việc', weight: 40, description: 'Mức độ hoàn thành mục tiêu, deadline và chất lượng sản phẩm/nghiệp vụ' },
  { id: 2, name: 'Kỷ luật thời gian, ca làm & Chấp hành nội quy', weight: 30, description: 'Tuân thủ giờ giấc chấm công, quy trình làm việc và tác phong chuyên nghiệp' },
  { id: 3, name: 'Tinh thần hợp tác, giao tiếp & Làm việc nhóm', weight: 20, description: 'Phối hợp hiệu quả với đồng nghiệp, hỗ trợ nhóm và tiếp thu góp ý' },
  { id: 4, name: 'Sáng kiến cải tiến & Chủ động giải quyết vấn đề', weight: 10, description: 'Đề xuất giải pháp mới, tối ưu hiệu suất và chủ động xử lý sự cố' }
];

function computeGradeRank(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B+';
  if (score >= 65) return 'B';
  if (score >= 50) return 'C';
  return 'D';
}

async function ensureKpiDetailTable(pool) {
  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'tblKpiEvaluationDetail')
    BEGIN
      CREATE TABLE tblKpiEvaluationDetail (
        DetailId INT IDENTITY(1,1) PRIMARY KEY,
        KpiId INT NOT NULL,
        CriterionName NVARCHAR(255) NOT NULL,
        WeightPercent DECIMAL(5,2) NOT NULL,
        Score DECIMAL(5,2) NOT NULL
      );
    END
  `);
}

export class KpiModel {
  static async getCriteriaConfig() {
    const pool = await connectDb();
    const res = await pool.request()
      .input('Key', sql.VarChar(50), 'KPI_CRITERIA_CONFIG')
      .query('SELECT SettingValue FROM tblSystemSetting WHERE SettingKey = @Key');

    if (res.recordset.length > 0 && res.recordset[0].SettingValue) {
      try {
        const parsed = JSON.parse(res.recordset[0].SettingValue);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      } catch {
        // Fallback to default criteria
      }
    }
    return DEFAULT_CRITERIA;
  }

  static async saveCriteriaConfig(criteriaList) {
    if (!Array.isArray(criteriaList) || criteriaList.length === 0) {
      throw new Error('Bộ tiêu chí đánh giá phải có ít nhất 1 tiêu chí!');
    }

    const totalWeight = criteriaList.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
    if (Math.round(totalWeight * 100) / 100 !== 100) {
      throw new Error(`Tổng trọng số các tiêu chí phải bằng 100% (hiện tại: ${totalWeight}%)!`);
    }

    const normalized = criteriaList.map((c, idx) => ({
      id: c.id || idx + 1,
      name: String(c.name || '').trim(),
      weight: Number(c.weight) || 0,
      description: String(c.description || '').trim()
    }));

    if (normalized.some(c => !c.name || c.weight <= 0)) {
      throw new Error('Mỗi tiêu chí phải có tên hợp lệ và trọng số lớn hơn 0%!');
    }

    const pool = await connectDb();
    const jsonStr = JSON.stringify(normalized);
    await pool.request()
      .input('Key', sql.VarChar(50), 'KPI_CRITERIA_CONFIG')
      .input('Val', sql.NVarChar(sql.MAX), jsonStr)
      .input('Desc', sql.NVarChar(255), 'Bộ tiêu chí & trọng số đánh giá hiệu suất KPI nhân viên')
      .query(`
        IF EXISTS (SELECT 1 FROM tblSystemSetting WHERE SettingKey = @Key)
          UPDATE tblSystemSetting SET SettingValue = @Val, UpdatedAt = SYSDATETIME() WHERE SettingKey = @Key
        ELSE
          INSERT INTO tblSystemSetting (SettingKey, SettingValue, Description) VALUES (@Key, @Val, @Desc)
      `);

    return normalized;
  }

  static async resolveManagerContext(pool, { userId, employeeId, departmentId, role }) {
    let mgrEmpId = employeeId ? Number(employeeId) : null;
    let mgrDeptId = departmentId ? Number(departmentId) : null;

    if ((!mgrEmpId || !mgrDeptId) && userId) {
      const empRes = await pool.request()
        .input('UserId', sql.Int, Number(userId))
        .query('SELECT TOP 1 EmployeeId, DepartmentId FROM tblEmployee WHERE UserId = @UserId');
      if (empRes.recordset.length > 0) {
        if (!mgrEmpId) mgrEmpId = empRes.recordset[0].EmployeeId;
        if (!mgrDeptId) mgrDeptId = empRes.recordset[0].DepartmentId;
      }
    }
    return { mgrEmpId, mgrDeptId, isAdminOrHr: ['Admin', 'HR'].includes(role) };
  }

  static async getTeamEvaluations({ periodCode, userId, employeeId, departmentId, role, search = '' }) {
    const pool = await connectDb();
    await ensureKpiDetailTable(pool);
    const criteria = await this.getCriteriaConfig();
    const { mgrEmpId, mgrDeptId, isAdminOrHr } = await this.resolveManagerContext(pool, {
      userId, employeeId, departmentId, role
    });

    const req = pool.request().input('PeriodCode', sql.VarChar(10), periodCode);
    const conds = ["ISNULL(e.WorkStatus, N'Đang làm việc') NOT IN (N'Đã nghỉ việc', N'Thôi việc')"];

    if (!isAdminOrHr && mgrEmpId) {
      req.input('MgrEmpId', sql.Int, mgrEmpId);
      req.input('MgrDeptId', sql.Int, mgrDeptId || 0);
      conds.push(`(
        e.ManagerId = @MgrEmpId
        OR (e.DepartmentId = @MgrDeptId AND e.EmployeeId != @MgrEmpId)
        OR e.DepartmentId IN (SELECT DepartmentId FROM tblDepartment WHERE ManagerEmployeeId = @MgrEmpId)
      )`);
    }

    if (search && search.trim()) {
      req.input('Search', sql.NVarChar(100), `%${search.trim()}%`);
      conds.push('(e.FullName LIKE @Search OR e.EmployeeCode LIKE @Search OR p.PositionName LIKE @Search)');
    }

    const empRes = await req.query(`
      SELECT
        e.EmployeeId, e.EmployeeCode, e.FullName, e.AvatarUrl,
        d.DepartmentName, p.PositionName,
        k.KpiId, k.ScoreTotal, k.GradeRank, k.AchievementNote, k.ImprovementNote,
        CONVERT(varchar, k.EvaluatedAt, 120) AS EvaluatedAt,
        ev.FullName AS EvaluatorName
      FROM tblEmployee e
      LEFT JOIN tblDepartment d ON e.DepartmentId = d.DepartmentId
      LEFT JOIN tblPosition p ON e.PositionId = p.PositionId
      LEFT JOIN tblKpiEvaluation k ON k.EmployeeId = e.EmployeeId AND k.PeriodCode = @PeriodCode
      LEFT JOIN tblEmployee ev ON k.EvaluatorEmployeeId = ev.EmployeeId
      WHERE ${conds.join(' AND ')}
      ORDER BY CASE WHEN k.KpiId IS NULL THEN 0 ELSE 1 END, e.EmployeeCode ASC
    `);

    const kpiIds = (empRes.recordset || []).map(r => r.KpiId).filter(Boolean);
    const detailMap = {};
    if (kpiIds.length > 0) {
      const detRes = await pool.request().query(`
        SELECT KpiId, CriterionName, WeightPercent, Score
        FROM tblKpiEvaluationDetail
        WHERE KpiId IN (${kpiIds.join(',')})
      `);
      (detRes.recordset || []).forEach(det => {
        if (!detailMap[det.KpiId]) detailMap[det.KpiId] = [];
        detailMap[det.KpiId].push(det);
      });
    }

    const members = (empRes.recordset || []).map(m => ({
      ...m,
      ScoreTotal: m.ScoreTotal !== null && m.ScoreTotal !== undefined ? Number(m.ScoreTotal) : null,
      Status: m.KpiId ? 'Đã đánh giá' : 'Chưa đánh giá',
      CriteriaDetails: m.KpiId ? (detailMap[m.KpiId] || []) : []
    }));

    const evaluated = members.filter(m => m.KpiId);
    const avgScore = evaluated.length > 0
      ? Math.round((evaluated.reduce((s, m) => s + (m.ScoreTotal || 0), 0) / evaluated.length) * 10) / 10
      : 0;

    return {
      periodCode,
      criteria,
      members,
      stats: {
        totalMembers: members.length,
        evaluatedCount: evaluated.length,
        pendingCount: members.length - evaluated.length,
        avgScore
      }
    };
  }

  static async saveEvaluation({
    employeeId,
    periodCode,
    evaluatorUserId,
    evaluatorEmployeeId,
    criteriaScores = [],
    achievementNote = '',
    improvementNote = ''
  }) {
    const pool = await connectDb();
    await ensureKpiDetailTable(pool);

    if (!employeeId || !periodCode) {
      throw new Error('Thiếu thông tin nhân viên hoặc kỳ đánh giá!');
    }
    if (!Array.isArray(criteriaScores) || criteriaScores.length === 0) {
      throw new Error('Vui lòng chấm điểm các tiêu chí đánh giá!');
    }

    let evalEmpId = evaluatorEmployeeId ? Number(evaluatorEmployeeId) : null;
    if (!evalEmpId && evaluatorUserId) {
      const r = await pool.request()
        .input('UserId', sql.Int, Number(evaluatorUserId))
        .query('SELECT TOP 1 EmployeeId FROM tblEmployee WHERE UserId = @UserId');
      evalEmpId = r.recordset[0]?.EmployeeId || null;
    }

    const totalWeight = criteriaScores.reduce((s, c) => s + (Number(c.weight) || 0), 0);
    const rawTotal = criteriaScores.reduce((s, c) => {
      const score = Math.min(100, Math.max(0, Number(c.score) || 0));
      const weight = Number(c.weight) || 0;
      return s + (score * weight) / (totalWeight || 100);
    }, 0);

    const scoreTotal = Math.round(rawTotal * 10) / 10;
    const gradeRank = computeGradeRank(scoreTotal);

    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      const existRes = await new sql.Request(transaction)
        .input('EmployeeId', sql.Int, Number(employeeId))
        .input('PeriodCode', sql.VarChar(10), periodCode)
        .query('SELECT KpiId FROM tblKpiEvaluation WHERE EmployeeId = @EmployeeId AND PeriodCode = @PeriodCode');

      let kpiId = existRes.recordset[0]?.KpiId;

      if (kpiId) {
        await new sql.Request(transaction)
          .input('KpiId', sql.Int, kpiId)
          .input('EvaluatorEmployeeId', sql.Int, evalEmpId)
          .input('ScoreTotal', sql.Decimal(5, 2), scoreTotal)
          .input('GradeRank', sql.VarChar(5), gradeRank)
          .input('AchievementNote', sql.NVarChar(sql.MAX), achievementNote || null)
          .input('ImprovementNote', sql.NVarChar(sql.MAX), improvementNote || null)
          .query(`
            UPDATE tblKpiEvaluation
            SET EvaluatorEmployeeId = @EvaluatorEmployeeId,
                ScoreTotal = @ScoreTotal,
                GradeRank = @GradeRank,
                AchievementNote = @AchievementNote,
                ImprovementNote = @ImprovementNote,
                EvaluatedAt = SYSDATETIME()
            WHERE KpiId = @KpiId
          `);

        await new sql.Request(transaction)
          .input('KpiId', sql.Int, kpiId)
          .query('DELETE FROM tblKpiEvaluationDetail WHERE KpiId = @KpiId');
      } else {
        const insRes = await new sql.Request(transaction)
          .input('EmployeeId', sql.Int, Number(employeeId))
          .input('PeriodCode', sql.VarChar(10), periodCode)
          .input('EvaluatorEmployeeId', sql.Int, evalEmpId)
          .input('ScoreTotal', sql.Decimal(5, 2), scoreTotal)
          .input('GradeRank', sql.VarChar(5), gradeRank)
          .input('AchievementNote', sql.NVarChar(sql.MAX), achievementNote || null)
          .input('ImprovementNote', sql.NVarChar(sql.MAX), improvementNote || null)
          .query(`
            INSERT INTO tblKpiEvaluation (
              EmployeeId, PeriodCode, EvaluatorEmployeeId, ScoreTotal, GradeRank,
              AchievementNote, ImprovementNote, EvaluatedAt
            )
            OUTPUT INSERTED.KpiId
            VALUES (
              @EmployeeId, @PeriodCode, @EvaluatorEmployeeId, @ScoreTotal, @GradeRank,
              @AchievementNote, @ImprovementNote, SYSDATETIME()
            )
          `);
        kpiId = insRes.recordset[0].KpiId;
      }

      for (const item of criteriaScores) {
        await new sql.Request(transaction)
          .input('KpiId', sql.Int, kpiId)
          .input('CriterionName', sql.NVarChar(255), String(item.name || ''))
          .input('WeightPercent', sql.Decimal(5, 2), Number(item.weight) || 0)
          .input('Score', sql.Decimal(5, 2), Math.min(100, Math.max(0, Number(item.score) || 0)))
          .query(`
            INSERT INTO tblKpiEvaluationDetail (KpiId, CriterionName, WeightPercent, Score)
            VALUES (@KpiId, @CriterionName, @WeightPercent, @Score)
          `);
      }

      await transaction.commit();
      return { KpiId: kpiId, ScoreTotal: scoreTotal, GradeRank: gradeRank };
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  }

  static async getEmployeeHistory(employeeId) {
    const pool = await connectDb();
    await ensureKpiDetailTable(pool);

    const empRes = await pool.request()
      .input('EmployeeId', sql.Int, Number(employeeId))
      .query(`
        SELECT e.EmployeeId, e.EmployeeCode, e.FullName, d.DepartmentName, p.PositionName
        FROM tblEmployee e
        LEFT JOIN tblDepartment d ON e.DepartmentId = d.DepartmentId
        LEFT JOIN tblPosition p ON e.PositionId = p.PositionId
        WHERE e.EmployeeId = @EmployeeId
      `);

    const evalRes = await pool.request()
      .input('EmployeeId', sql.Int, Number(employeeId))
      .query(`
        SELECT k.KpiId, k.PeriodCode, k.ScoreTotal, k.GradeRank,
               k.AchievementNote, k.ImprovementNote,
               CONVERT(varchar, k.EvaluatedAt, 120) AS EvaluatedAt,
               ev.FullName AS EvaluatorName
        FROM tblKpiEvaluation k
        LEFT JOIN tblEmployee ev ON k.EvaluatorEmployeeId = ev.EmployeeId
        WHERE k.EmployeeId = @EmployeeId
        ORDER BY k.PeriodCode DESC, k.KpiId DESC
      `);

    const kpiIds = (evalRes.recordset || []).map(r => r.KpiId);
    const detailMap = {};
    if (kpiIds.length > 0) {
      const detRes = await pool.request().query(`
        SELECT KpiId, CriterionName, WeightPercent, Score
        FROM tblKpiEvaluationDetail
        WHERE KpiId IN (${kpiIds.join(',')})
      `);
      (detRes.recordset || []).forEach(d => {
        if (!detailMap[d.KpiId]) detailMap[d.KpiId] = [];
        detailMap[d.KpiId].push(d);
      });
    }

    return {
      employee: empRes.recordset[0] || null,
      history: (evalRes.recordset || []).map(h => ({
        ...h,
        ScoreTotal: Number(h.ScoreTotal) || 0,
        CriteriaDetails: detailMap[h.KpiId] || []
      }))
    };
  }

  static async getMyEvaluations({ userId, employeeId, employeeCode }) {
    const pool = await connectDb();
    let targetEmpId = employeeId ? Number(employeeId) : null;

    if (!targetEmpId && employeeCode) {
      const r = await pool.request()
        .input('Code', sql.VarChar(50), employeeCode.trim())
        .query('SELECT TOP 1 EmployeeId FROM tblEmployee WHERE LOWER(EmployeeCode) = LOWER(@Code)');
      targetEmpId = r.recordset[0]?.EmployeeId || null;
    }

    if (!targetEmpId && userId) {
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
      targetEmpId = r.recordset[0]?.EmployeeId || null;
    }

    if (!targetEmpId) {
      return { employee: null, history: [] };
    }

    return await this.getEmployeeHistory(targetEmpId);
  }
}
