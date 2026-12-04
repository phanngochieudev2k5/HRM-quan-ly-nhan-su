import { connectDb, sql } from '../Config/DbConfig.js';

const employeeCte = `
  WITH employeeData AS (
    SELECT
      e.EmployeeId AS employeeId,
      e.EmployeeCode AS employeeCode,
      e.FullName AS fullName,
      e.DepartmentId AS departmentId,
      d.DepartmentName AS departmentName,
      e.PositionId AS positionId,
      p.PositionName AS positionName,
      COALESCE(CONVERT(date, e.JoinDate), contracts.firstContractDate) AS hireDate,
      COALESCE(
        contracts.lastTerminationDate,
        CASE WHEN ISNULL(e.WorkStatus, N'') IN
          (N'Đã nghỉ việc', N'Đã thôi việc', N'Thôi việc', N'Nghỉ việc')
          THEN CAST(GETDATE() AS date) END
      ) AS terminationDate,
      e.WorkStatus AS workStatus,
      e.Email AS email,
      e.Phone AS phone,
      currentContract.contractStatus AS contractStatus
    FROM tblEmployee e
    LEFT JOIN tblDepartment d ON d.DepartmentId = e.DepartmentId
    LEFT JOIN tblPosition p ON p.PositionId = e.PositionId
    OUTER APPLY (
      SELECT
        MIN(c.StartDate) AS firstContractDate,
        MAX(c.TerminationDate) AS lastTerminationDate
      FROM tblContract c
      WHERE c.EmployeeId = e.EmployeeId
    ) contracts
    OUTER APPLY (
      SELECT TOP 1 c.Status AS contractStatus
      FROM tblContract c
      WHERE c.EmployeeId = e.EmployeeId
      ORDER BY c.StartDate DESC, c.ContractId DESC
    ) currentContract
  )
`;

const reportScope = `
  (@departmentId IS NULL OR departmentId = @departmentId)
  AND (@positionId IS NULL OR positionId = @positionId)
  AND (
    @workStatus = N'all'
    OR (@workStatus = N'active' AND (terminationDate IS NULL OR terminationDate > @toDate))
    OR (@workStatus = N'terminated' AND terminationDate <= @toDate)
    OR (@workStatus NOT IN (N'all', N'active', N'terminated') AND workStatus = @workStatus)
  )
  AND (
    @search IS NULL OR employeeCode LIKE @search OR fullName LIKE @search
  )
`;

const tenureBucketExpression = `
  CASE
    WHEN DATEADD(MONTH, 6, hireDate) > @toDate THEN N'lt6'
    WHEN DATEADD(YEAR, 1, hireDate) > @toDate THEN N'6to12'
    WHEN DATEADD(YEAR, 3, hireDate) > @toDate THEN N'1to3'
    WHEN DATEADD(YEAR, 5, hireDate) > @toDate THEN N'3to5'
    ELSE N'gt5'
  END
`;

function bindFilters(request, filters) {
  request.input('fromDate', sql.Date, filters.fromDate);
  request.input('toDate', sql.Date, filters.toDate);
  request.input('departmentId', sql.Int, filters.departmentId);
  request.input('positionId', sql.Int, filters.positionId);
  request.input('workStatus', sql.NVarChar(50), filters.workStatus);
  request.input('search', sql.NVarChar(100), filters.search ? `%${filters.search}%` : null);
  request.input('tenureBucket', sql.NVarChar(10), filters.tenureBucket || null);
}

export class HrReportsService {
  static async getReport(filters, { exportAll = false } = {}) {
    const pool = await connectDb();
    const baseRequest = () => {
      const request = pool.request();
      bindFilters(request, filters);
      return request;
    };

    const [turnoverResult, tenureResult, employeeResult] = await Promise.all([
      baseRequest().query(`
        ${employeeCte}
        SELECT
          COALESCE(SUM(CASE WHEN hireDate < @fromDate
            AND (terminationDate IS NULL OR terminationDate >= @fromDate) THEN 1 ELSE 0 END), 0) AS openingHeadcount,
          COALESCE(SUM(CASE WHEN hireDate >= @fromDate
            AND hireDate < DATEADD(DAY, 1, @toDate) THEN 1 ELSE 0 END), 0) AS newHires,
          COALESCE(SUM(CASE WHEN terminationDate >= @fromDate
            AND terminationDate < DATEADD(DAY, 1, @toDate) THEN 1 ELSE 0 END), 0) AS terminations,
          COALESCE(SUM(CASE WHEN hireDate < DATEADD(DAY, 1, @toDate)
            AND (terminationDate IS NULL OR terminationDate > @toDate) THEN 1 ELSE 0 END), 0) AS closingHeadcount
        FROM employeeData
        WHERE hireDate IS NOT NULL AND ${reportScope};

        ${employeeCte}
        SELECT
          departmentId,
          COALESCE(departmentName, N'Chưa phân phòng ban') AS departmentName,
          COALESCE(SUM(CASE WHEN hireDate >= @fromDate
            AND hireDate < DATEADD(DAY, 1, @toDate) THEN 1 ELSE 0 END), 0) AS newHires,
          COALESCE(SUM(CASE WHEN terminationDate >= @fromDate
            AND terminationDate < DATEADD(DAY, 1, @toDate) THEN 1 ELSE 0 END), 0) AS terminations,
          COALESCE(SUM(CASE WHEN hireDate < DATEADD(DAY, 1, @toDate)
            AND (terminationDate IS NULL OR terminationDate > @toDate) THEN 1 ELSE 0 END), 0) AS closingHeadcount
        FROM employeeData
        WHERE hireDate IS NOT NULL AND ${reportScope}
        GROUP BY departmentId, departmentName
        ORDER BY departmentName;

        ${employeeCte}
        , months AS (
          SELECT DATEFROMPARTS(YEAR(@fromDate), MONTH(@fromDate), 1) AS monthStart
          UNION ALL
          SELECT DATEADD(MONTH, 1, monthStart)
          FROM months
          WHERE monthStart < DATEFROMPARTS(YEAR(@toDate), MONTH(@toDate), 1)
        )
        SELECT
          CONVERT(varchar(7), m.monthStart, 120) AS month,
          COALESCE(SUM(CASE WHEN e.hireDate >= @fromDate
            AND e.hireDate < DATEADD(DAY, 1, @toDate)
            AND e.hireDate >= m.monthStart
            AND e.hireDate < DATEADD(MONTH, 1, m.monthStart) THEN 1 ELSE 0 END), 0) AS newHires,
          COALESCE(SUM(CASE WHEN e.terminationDate >= @fromDate
            AND e.terminationDate < DATEADD(DAY, 1, @toDate)
            AND e.terminationDate >= m.monthStart
            AND e.terminationDate < DATEADD(MONTH, 1, m.monthStart) THEN 1 ELSE 0 END), 0) AS terminations
        FROM months m
        LEFT JOIN employeeData e ON ${reportScope}
          AND e.hireDate IS NOT NULL
        GROUP BY m.monthStart
        ORDER BY m.monthStart
        OPTION (MAXRECURSION 120);
      `),
      baseRequest().query(`
        ${employeeCte}
        SELECT
          COALESCE(AVG(CASE WHEN hireDate <= @toDate
            AND (terminationDate IS NULL OR terminationDate > @toDate)
            THEN DATEDIFF(DAY, hireDate, @toDate) / 365.25 END), 0) AS averageTenureYears,
          COALESCE(SUM(CASE WHEN hireDate <= @toDate
            AND (terminationDate IS NULL OR terminationDate > @toDate)
            AND DATEADD(YEAR, 3, hireDate) <= @toDate THEN 1 ELSE 0 END), 0) AS longTenureCount,
          COALESCE(SUM(CASE WHEN hireDate <= @toDate
            AND (terminationDate IS NULL OR terminationDate > @toDate)
            AND DATEADD(MONTH, 6, hireDate) > @toDate THEN 1 ELSE 0 END), 0) AS newEmployeeCount,
          COALESCE(SUM(CASE WHEN hireDate <= @toDate
            AND (terminationDate IS NULL OR terminationDate > @toDate) THEN 1 ELSE 0 END), 0) AS activeCount
        FROM employeeData
        WHERE hireDate IS NOT NULL AND ${reportScope};

        ${employeeCte}
        SELECT
          ${tenureBucketExpression} AS bucket,
          COUNT(*) AS employeeCount
        FROM employeeData
        WHERE hireDate IS NOT NULL
          AND hireDate <= @toDate
          AND (terminationDate IS NULL OR terminationDate > @toDate)
          AND ${reportScope}
        GROUP BY ${tenureBucketExpression};
      `),
      (async () => {
        const request = baseRequest();
        const page = exportAll ? 1 : filters.page;
        const pageSize = exportAll ? 50000 : filters.pageSize;
        request.input('offset', sql.Int, (page - 1) * pageSize);
        request.input('pageSize', sql.Int, pageSize);
        return request.query(`
          ${employeeCte}
          SELECT COUNT(*) AS total
          FROM employeeData
          WHERE hireDate IS NOT NULL
            AND hireDate <= @toDate
            AND (@tenureBucket IS NULL OR ${tenureBucketExpression} = @tenureBucket)
            AND ${reportScope};

          ${employeeCte}
          SELECT
            employeeId,
            employeeCode,
            fullName,
            COALESCE(departmentName, N'Chưa phân phòng ban') AS departmentName,
            COALESCE(positionName, N'Chưa cập nhật') AS positionName,
            CONVERT(varchar(10), hireDate, 23) AS hireDate,
            CAST(DATEDIFF(DAY, hireDate, @toDate) / 365.25 AS decimal(8, 2)) AS tenureYears,
            ${tenureBucketExpression} AS tenureBucket,
            COALESCE(workStatus, N'Chưa cập nhật') AS workStatus,
            COALESCE(contractStatus, N'Chưa có hợp đồng') AS contractStatus,
            email,
            phone
          FROM employeeData
          WHERE hireDate IS NOT NULL
            AND hireDate <= @toDate
            AND (@tenureBucket IS NULL OR ${tenureBucketExpression} = @tenureBucket)
            AND ${reportScope}
          ORDER BY employeeCode, fullName
          OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
        `);
      })(),
    ]);

    const turnover = turnoverResult.recordsets[0]?.[0] || {};
    const tenure = tenureResult.recordsets[0]?.[0] || {};
    const allBuckets = [
      { key: 'lt6', label: 'Dưới 6 tháng' },
      { key: '6to12', label: '6–12 tháng' },
      { key: '1to3', label: '1–3 năm' },
      { key: '3to5', label: '3–5 năm' },
      { key: 'gt5', label: 'Trên 5 năm' },
    ];
    const bucketCounts = new Map(
      (tenureResult.recordsets[1] || []).map((row) => [row.bucket, Number(row.employeeCount) || 0]),
    );
    const activeCount = Number(tenure.activeCount) || 0;
    const openingHeadcount = Number(turnover.openingHeadcount) || 0;
    const newHires = Number(turnover.newHires) || 0;
    const terminations = Number(turnover.terminations) || 0;
    const closingHeadcount = Number(turnover.closingHeadcount) || 0;
    const averageHeadcount = (openingHeadcount + closingHeadcount) / 2;
    const totalEmployees = Number(employeeResult.recordsets[0]?.[0]?.total) || 0;
    const page = exportAll ? 1 : filters.page;
    const pageSize = exportAll ? 50000 : filters.pageSize;

    return {
      filters: {
        reportType: filters.reportType,
        fromDate: filters.fromDate,
        toDate: filters.toDate,
        departmentId: filters.departmentId ?? 'all',
        positionId: filters.positionId ?? 'all',
        workStatus: filters.workStatus,
        tenureBucket: filters.tenureBucket || null,
        search: filters.search,
      },
      kpis: {
        openingHeadcount,
        newHires,
        terminations,
        closingHeadcount,
        turnoverRate: averageHeadcount
          ? Number(((terminations / averageHeadcount) * 100).toFixed(1))
          : 0,
        averageTenureYears: Number(Number(tenure.averageTenureYears || 0).toFixed(1)),
        longTenureCount: Number(tenure.longTenureCount) || 0,
        newEmployeeShare: activeCount
          ? Number((((Number(tenure.newEmployeeCount) || 0) / activeCount) * 100).toFixed(1))
          : 0,
        activeCount,
      },
      departmentMovements: turnoverResult.recordsets[1] || [],
      monthlyMovements: turnoverResult.recordsets[2] || [],
      tenureBuckets: allBuckets.map((bucket) => {
        const count = bucketCounts.get(bucket.key) || 0;
        return {
          ...bucket,
          count,
          percentage: activeCount ? Number(((count / activeCount) * 100).toFixed(1)) : 0,
        };
      }),
      employees: employeeResult.recordsets[1] || [],
      pagination: {
        total: totalEmployees,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(totalEmployees / pageSize)),
      },
    };
  }
}
