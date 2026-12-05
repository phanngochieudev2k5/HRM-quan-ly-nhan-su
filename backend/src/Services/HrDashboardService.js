import { connectDb, sql } from '../Config/DbConfig.js';

const activeEmployees = `
  ISNULL(e.WorkStatus, N'Đang làm việc')
    NOT IN (N'Đã nghỉ việc', N'Đã thôi việc', N'Thôi việc', N'Nghỉ việc')
`;

const addFilters = (request, departmentId) => {
  request.input('departmentId', sql.Int, departmentId || null);
};

const departmentFilter = (alias = 'e') =>
  `(@departmentId IS NULL OR ${alias}.DepartmentId = @departmentId)`;

export class HrDashboardService {
  static async getDashboard({ month, year, departmentId }) {
    const pool = await connectDb();
    const periodStart = new Date(year, month - 1, 1);
    const periodEnd = new Date(year, month, 1);
    const trendStart = new Date(year, month - 6, 1);

    const dateRequest = () => {
      const request = pool.request();
      request.input('periodStart', sql.Date, periodStart);
      request.input('periodEnd', sql.Date, periodEnd);
      request.input('trendStart', sql.Date, trendStart);
      addFilters(request, departmentId);
      return request;
    };

    const [
      kpiResult,
      pipelineResult,
      jobsResult,
      trendResult,
      departmentResult,
      contractResult,
      genderResult,
      tenureResult,
      contractsResult,
      actionsResult,
    ] = await Promise.all([
      dateRequest().query(`
        SELECT
          (SELECT COUNT(*) FROM tblEmployee e
           WHERE ${activeEmployees} AND ${departmentFilter()}) AS totalActiveEmployees,
          (SELECT COUNT(*) FROM tblEmployee e
           WHERE ${departmentFilter()} AND e.JoinDate >= @periodStart
             AND e.JoinDate < @periodEnd) AS newHiresThisMonth,
          (SELECT COUNT(*) FROM tblContract c
           INNER JOIN tblEmployee e ON e.EmployeeId = c.EmployeeId
           WHERE ${departmentFilter()}
             AND ISNULL(c.Status, N'') <> N'Đã chấm dứt'
             AND (c.Status = N'Sắp hết hạn' OR (c.EndDate >= CAST(GETDATE() AS DATE)
               AND c.EndDate <= DATEADD(DAY, 30, CAST(GETDATE() AS DATE))))) AS expiringContractsCount,
          (SELECT COUNT(*) FROM tblRecruitmentJob j
           WHERE (@departmentId IS NULL OR j.DepartmentId = @departmentId)
             AND j.Status IN (N'Approved', N'Open', N'Đang tuyển', N'Đang mở', N'Mở')) AS openPositionsCount,
          (SELECT COUNT(*) FROM tblCandidate c
           INNER JOIN tblRecruitmentJob j ON j.JobId = c.JobId
           WHERE (@departmentId IS NULL OR j.DepartmentId = @departmentId)
             AND c.Stage NOT IN (N'Hired', N'Rejected', N'Từ chối', N'Đã tuyển')) AS totalActiveCandidates,
          (SELECT COUNT(*) FROM tblEmployee e
           INNER JOIN tblContract c ON c.EmployeeId = e.EmployeeId
           WHERE ${departmentFilter()} AND c.TerminationDate >= @periodStart
             AND c.TerminationDate < @periodEnd) AS resignationsThisMonth
      `),
      dateRequest().query(`
        SELECT
          COUNT(*) AS applied,
          SUM(CASE WHEN c.Stage IN (N'Screening', N'Interviewing', N'Offered', N'Hired') THEN 1 ELSE 0 END) AS screened,
          SUM(CASE WHEN c.Stage IN (N'Interviewing', N'Offered', N'Hired') THEN 1 ELSE 0 END) AS interviewed,
          SUM(CASE WHEN c.Stage IN (N'Offered', N'Hired') THEN 1 ELSE 0 END) AS offered,
          SUM(CASE WHEN c.Stage = N'Hired' THEN 1 ELSE 0 END) AS hired
        FROM tblCandidate c
        INNER JOIN tblRecruitmentJob j ON j.JobId = c.JobId
        WHERE (@departmentId IS NULL OR j.DepartmentId = @departmentId)
      `),
      dateRequest().query(`
        SELECT TOP 8
          j.JobId AS jobId, j.JobTitle AS jobTitle, j.Status AS status,
          j.TargetQuantity AS targetQuantity, d.DepartmentName AS departmentName,
          COALESCE(SUM(CASE WHEN c.Stage = N'Hired' THEN 1 ELSE 0 END), 0) AS hiredQuantity,
          COUNT(c.CandidateId) AS candidateCount,
          CONVERT(varchar(10), j.Deadline, 23) AS deadline
        FROM tblRecruitmentJob j
        LEFT JOIN tblDepartment d ON d.DepartmentId = j.DepartmentId
        LEFT JOIN tblCandidate c ON c.JobId = j.JobId
        WHERE (@departmentId IS NULL OR j.DepartmentId = @departmentId)
          AND j.Status IN (N'Approved', N'Open', N'Đang tuyển', N'Đang mở', N'Mở')
        GROUP BY j.JobId, j.JobTitle, j.Status, j.TargetQuantity, d.DepartmentName, j.Deadline
        ORDER BY CASE WHEN j.Deadline < CAST(GETDATE() AS DATE) THEN 0 ELSE 1 END, j.Deadline
      `),
      dateRequest().query(`
        WITH months AS (
          SELECT DATEADD(MONTH, monthOffset, @trendStart) AS monthStart
          FROM (VALUES (0), (1), (2), (3), (4), (5)) AS monthValues(monthOffset)
        ),
        activeAtStart AS (
          SELECT COUNT(*) AS headcount
          FROM tblEmployee e
          OUTER APPLY (
            SELECT MAX(c.TerminationDate) AS terminationDate
            FROM tblContract c WHERE c.EmployeeId = e.EmployeeId
          ) termination
          WHERE e.JoinDate < @trendStart AND ${departmentFilter()}
            AND (${activeEmployees} OR termination.terminationDate >= @trendStart)
        )
        SELECT
          FORMAT(m.monthStart, 'yyyy-MM') AS month,
          CONVERT(varchar(7), m.monthStart, 120) AS label,
          (SELECT COUNT(*) FROM tblEmployee e
           WHERE ${departmentFilter()} AND e.JoinDate >= m.monthStart
             AND e.JoinDate < DATEADD(MONTH, 1, m.monthStart)) AS joined,
          (SELECT COUNT(DISTINCT e.EmployeeId)
           FROM tblEmployee e INNER JOIN tblContract c ON c.EmployeeId = e.EmployeeId
           WHERE ${departmentFilter()} AND c.TerminationDate >= m.monthStart
             AND c.TerminationDate < DATEADD(MONTH, 1, m.monthStart)) AS resigned,
          (SELECT headcount FROM activeAtStart)
          + (SELECT COUNT(*) FROM tblEmployee e
             WHERE ${departmentFilter()} AND e.JoinDate >= @trendStart
               AND e.JoinDate < DATEADD(MONTH, 1, m.monthStart))
          - (SELECT COUNT(DISTINCT e.EmployeeId)
             FROM tblEmployee e INNER JOIN tblContract c ON c.EmployeeId = e.EmployeeId
             WHERE ${departmentFilter()} AND c.TerminationDate >= @trendStart
               AND c.TerminationDate < DATEADD(MONTH, 1, m.monthStart)) AS total
        FROM months m
        ORDER BY m.monthStart
      `),
      dateRequest().query(`
        SELECT d.DepartmentId AS departmentId, d.DepartmentName AS departmentName,
          COUNT(e.EmployeeId) AS employeeCount
        FROM tblDepartment d
        LEFT JOIN tblEmployee e ON e.DepartmentId = d.DepartmentId AND ${activeEmployees}
        WHERE (@departmentId IS NULL OR d.DepartmentId = @departmentId)
        GROUP BY d.DepartmentId, d.DepartmentName
        ORDER BY employeeCount DESC, d.DepartmentName
      `),
      dateRequest().query(`
        SELECT category, COUNT(*) AS count
        FROM (
          SELECT CASE
            WHEN c.ContractId IS NULL THEN N'Chưa có HĐ'
            WHEN c.Status = N'Sắp hết hạn' OR (c.EndDate >= CAST(GETDATE() AS DATE)
              AND c.EndDate <= DATEADD(DAY, 30, CAST(GETDATE() AS DATE))) THEN N'Sắp hết hạn'
            WHEN c.ContractType LIKE N'%thử việc%' OR c.Status = N'Thử việc' THEN N'Thử việc'
            ELSE N'Hiệu lực'
          END AS category
          FROM tblEmployee e
          OUTER APPLY (
            SELECT TOP 1 ContractId, Status, ContractType, EndDate
            FROM tblContract WHERE EmployeeId = e.EmployeeId
            ORDER BY CASE WHEN Status = N'Hiệu lực' THEN 0 ELSE 1 END, EndDate DESC
          ) c
          WHERE ${activeEmployees} AND ${departmentFilter()}
        ) contractStatus
        GROUP BY category
      `),
      dateRequest().query(`
        SELECT COALESCE(NULLIF(LTRIM(RTRIM(e.Gender)), N''), N'Chưa cập nhật') AS gender,
          COUNT(*) AS count
        FROM tblEmployee e
        WHERE ${activeEmployees} AND ${departmentFilter()}
        GROUP BY COALESCE(NULLIF(LTRIM(RTRIM(e.Gender)), N''), N'Chưa cập nhật')
        ORDER BY count DESC
      `),
      dateRequest().query(`
        SELECT category, COUNT(*) AS count FROM (
          SELECT CASE
            WHEN DATEDIFF(YEAR, e.JoinDate, GETDATE()) < 1 THEN N'Dưới 1 năm'
            WHEN DATEDIFF(YEAR, e.JoinDate, GETDATE()) < 3 THEN N'1–3 năm'
            WHEN DATEDIFF(YEAR, e.JoinDate, GETDATE()) < 5 THEN N'3–5 năm'
            ELSE N'Trên 5 năm'
          END AS category
          FROM tblEmployee e WHERE ${activeEmployees} AND ${departmentFilter()}
        ) tenure GROUP BY category
      `),
      dateRequest().query(`
        SELECT TOP 8 c.ContractId AS contractId, c.ContractNumber AS contractNumber,
          e.EmployeeCode AS employeeCode, e.FullName AS employeeName,
          d.DepartmentName AS departmentName,
          CONVERT(varchar(10), c.EndDate, 23) AS endDate,
          DATEDIFF(DAY, CAST(GETDATE() AS DATE), c.EndDate) AS daysRemaining
        FROM tblContract c
        INNER JOIN tblEmployee e ON e.EmployeeId = c.EmployeeId
        LEFT JOIN tblDepartment d ON d.DepartmentId = e.DepartmentId
        WHERE ${departmentFilter()} AND ISNULL(c.Status, N'') <> N'Đã chấm dứt'
          AND (c.Status = N'Sắp hết hạn' OR (c.EndDate >= CAST(GETDATE() AS DATE)
            AND c.EndDate <= DATEADD(DAY, 30, CAST(GETDATE() AS DATE))))
        ORDER BY c.EndDate
      `),
      dateRequest().query(`
        SELECT TOP 8 actionType, itemId, title, detail, actionDate, departmentName
        FROM (
          SELECT N'leave' AS actionType, lr.LeaveRequestId AS itemId,
            e.FullName AS title, CONCAT(N'Đơn nghỉ phép · ', lr.TotalDays, N' ngày') AS detail,
            CONVERT(varchar(10), lr.StartDate, 23) AS actionDate, d.DepartmentName AS departmentName,
            lr.CreatedAt AS sortDate
          FROM tblLeaveRequest lr
          INNER JOIN tblEmployee e ON e.EmployeeId = lr.EmployeeId
          LEFT JOIN tblDepartment d ON d.DepartmentId = e.DepartmentId
          WHERE lr.Status = N'Pending' AND ${departmentFilter()}
          UNION ALL
          SELECT N'recruitment', j.JobId, j.JobTitle, N'Yêu cầu tuyển dụng chờ duyệt',
            CONVERT(varchar(10), j.Deadline, 23), d.DepartmentName, j.CreatedAt
          FROM tblRecruitmentJob j
          LEFT JOIN tblDepartment d ON d.DepartmentId = j.DepartmentId
          WHERE j.Status IN (N'Pending', N'Chờ duyệt')
            AND (@departmentId IS NULL OR j.DepartmentId = @departmentId)
          UNION ALL
          SELECT N'onboarding', o.OnboardingId, o.CandidateName,
            CONCAT(o.PositionName, N' · ', o.Status),
            CONVERT(varchar(10), o.StartDate, 23), d.DepartmentName, o.StartDate
          FROM tblOnboarding o
          LEFT JOIN tblDepartment d ON d.DepartmentId = o.DepartmentId
          WHERE o.Status NOT IN (N'Đã hoàn tất', N'Đã hủy', N'Đã huỷ')
            AND (@departmentId IS NULL OR o.DepartmentId = @departmentId)
        ) actions
        ORDER BY sortDate
      `),
    ]);

    const kpi = kpiResult.recordset[0] || {};
    const totalActiveEmployees = Number(kpi.totalActiveEmployees) || 0;
    const newHiresThisMonth = Number(kpi.newHiresThisMonth) || 0;
    const resignations = Number(kpi.resignationsThisMonth) || 0;
    const netChange = newHiresThisMonth - resignations;
    const previousHeadcount = Math.max(totalActiveEmployees - netChange, 0);
    const conversionStages = pipelineResult.recordset[0] || {};
    const funnel = [
      { stage: 'Ứng tuyển', key: 'applied', count: Number(conversionStages.applied) || 0 },
      { stage: 'Sàng lọc', key: 'screened', count: Number(conversionStages.screened) || 0 },
      { stage: 'Phỏng vấn', key: 'interviewed', count: Number(conversionStages.interviewed) || 0 },
      { stage: 'Gửi offer', key: 'offered', count: Number(conversionStages.offered) || 0 },
      { stage: 'Nhận việc', key: 'hired', count: Number(conversionStages.hired) || 0 },
    ].map((item, index, stages) => ({
      ...item,
      conversionRate: index === 0 || !stages[index - 1].count
        ? (index === 0 ? 100 : 0)
        : Math.round((item.count / stages[index - 1].count) * 100),
    }));

    return {
      period: { month, year },
      kpis: {
        totalActiveEmployees,
        delta: netChange,
        deltaPercent: previousHeadcount ? Number(((netChange / previousHeadcount) * 100).toFixed(1)) : 0,
        newHiresThisMonth,
        resignationsThisMonth: resignations,
        turnoverRate: Number(((resignations / Math.max((totalActiveEmployees + previousHeadcount) / 2, 1)) * 100).toFixed(1)),
        openPositionsCount: Number(kpi.openPositionsCount) || 0,
        totalActiveCandidates: Number(kpi.totalActiveCandidates) || 0,
        expiringContractsCount: Number(kpi.expiringContractsCount) || 0,
      },
      funnel,
      openJobs: jobsResult.recordset || [],
      headcountTrend: trendResult.recordset || [],
      departmentBreakdown: departmentResult.recordset || [],
      contractBreakdown: contractResult.recordset || [],
      genderBreakdown: genderResult.recordset || [],
      tenureBreakdown: tenureResult.recordset || [],
      expiringContracts: contractsResult.recordset || [],
      actions: actionsResult.recordset || [],
    };
  }
}
