import { LeaveService } from '../Services/LeaveService.js';
import { sendSuccess, sendError } from '../Utils/ResponseHelper.js';
import { connectDb, sql } from '../Config/DbConfig.js';

const resolveEmployeeId = async (req, fallbackVal = null) => {
  if (req.user?.employeeId) {
    const parsed = parseInt(req.user.employeeId, 10);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }

  if (req.user?.userId) {
    try {
      const pool = await connectDb();
      const res = await pool.request()
        .input('uid', sql.Int, req.user.userId)
        .query('SELECT EmployeeId FROM tblEmployee WHERE UserId = @uid');
      if (res.recordset && res.recordset.length > 0 && res.recordset[0].EmployeeId) {
        return res.recordset[0].EmployeeId;
      }
    } catch (e) {
      console.warn('[resolveEmployeeId] DB query error:', e.message);
    }
  }

  if (fallbackVal && fallbackVal !== 'me' && fallbackVal !== 'undefined' && fallbackVal !== 'null') {
    const parsed = parseInt(fallbackVal, 10);
    if (!Number.isNaN(parsed) && parsed > 0) {
      try {
        const pool = await connectDb();
        const chk = await pool.request()
          .input('eid', sql.Int, parsed)
          .query('SELECT EmployeeId FROM tblEmployee WHERE EmployeeId = @eid');
        if (chk.recordset && chk.recordset.length > 0) return parsed;

        const chkUser = await pool.request()
          .input('uid', sql.Int, parsed)
          .query('SELECT EmployeeId FROM tblEmployee WHERE UserId = @uid');
        if (chkUser.recordset && chkUser.recordset.length > 0 && chkUser.recordset[0].EmployeeId) {
          return chkUser.recordset[0].EmployeeId;
        }
      } catch (err) {
        return parsed;
      }
      return parsed;
    }
  }

  return null;
};

export class LeaveController {
  static async getLeaveTypes(req, res) {
    try {
      const types = await LeaveService.getLeaveTypes();
      return sendSuccess(res, types, 'Lấy danh mục loại nghỉ phép thành công!');
    } catch (error) {
      console.error('[LeaveController.getLeaveTypes] Error:', error);
      return sendError(res, error.message, error.statusCode || 500, error);
    }
  }

  static async getQuota(req, res) {
    try {
      const { employeeId } = req.params;
      const { year } = req.query;
      const effectiveEmpId = await resolveEmployeeId(req, employeeId);
      const quota = await LeaveService.getQuota(effectiveEmpId, year);
      return sendSuccess(res, quota, 'Lấy thông tin hạn mức phép thành công!');
    } catch (error) {
      console.error('[LeaveController.getQuota] Error:', error);
      return sendError(res, error.message, error.statusCode || 500, error);
    }
  }

  static async getMyRequests(req, res) {
    try {
      const employeeId = await resolveEmployeeId(req, req.query.employeeId);
      const { year } = req.query;
      if (!employeeId) {
        return sendSuccess(res, [], 'Chưa có thông tin nhân viên liên kết.');
      }
      const requests = await LeaveService.getMyRequests(employeeId, year);
      return sendSuccess(res, requests, 'Lấy lịch sử đơn nghỉ phép cá nhân thành công!');
    } catch (error) {
      console.error('[LeaveController.getMyRequests] Error:', error);
      return sendError(res, error.message, error.statusCode || 500, error);
    }
  }

  static async createRequest(req, res) {
    try {
      const employeeId = await resolveEmployeeId(req, req.body.employeeId);
      if (!employeeId) {
        return sendError(res, 'Vui lòng xác định mã nhân viên nộp đơn!', 400);
      }
      const payload = {
        ...req.body,
        employeeId
      };
      const created = await LeaveService.createLeaveRequest(payload);
      return sendSuccess(res, created, `Nộp đơn xin nghỉ phép [${created.RequestCode}] thành công!`, 201);
    } catch (error) {
      console.error('[LeaveController.createRequest] Error:', error);
      return sendError(res, error.message, error.statusCode || 500, error);
    }
  }

  static async cancelRequest(req, res) {
    try {
      const { id } = req.params;
      const employeeId = await resolveEmployeeId(req, req.body.employeeId);
      const cancelled = await LeaveService.cancelRequest(id, employeeId);
      return sendSuccess(res, cancelled, 'Hủy đơn xin nghỉ phép thành công!');
    } catch (error) {
      console.error('[LeaveController.cancelRequest] Error:', error);
      return sendError(res, error.message, error.statusCode || 500, error);
    }
  }

  static async getTeamRequests(req, res) {
    try {
      const userId = req.user?.userId;
      const userRole = req.user?.role;
      const managerId = await resolveEmployeeId(req, req.query.managerId);
      const { status, search, q } = req.query;

      const requests = await LeaveService.getTeamRequests({
        managerId,
        userId,
        userRole,
        status: status || 'ALL',
        search: search || q || ''
      });
      return sendSuccess(res, requests, 'Lấy danh sách đơn nghỉ phép nhóm thành công!');
    } catch (error) {
      console.error('[LeaveController.getTeamRequests] Error:', error);
      return sendError(res, error.message, error.statusCode || 500, error);
    }
  }

  static async approveRequest(req, res) {
    try {
      const { id } = req.params;
      const approverEmployeeId = (await resolveEmployeeId(req, req.body.approverEmployeeId)) || 1;
      const { responseNote } = req.body;
      const approved = await LeaveService.approveRequest(id, approverEmployeeId, responseNote);
      return sendSuccess(
        res,
        approved,
        `Đã phê duyệt đơn nghỉ phép [${approved.RequestCode}] thành công và đồng bộ dữ liệu vào bảng chấm công!`
      );
    } catch (error) {
      console.error('[LeaveController.approveRequest] Error:', error);
      return sendError(res, error.message, error.statusCode || 500, error);
    }
  }

  static async rejectRequest(req, res) {
    try {
      const { id } = req.params;
      const approverEmployeeId = (await resolveEmployeeId(req, req.body.approverEmployeeId)) || 1;
      const { responseNote } = req.body;
      const rejected = await LeaveService.rejectRequest(id, approverEmployeeId, responseNote);
      return sendSuccess(res, rejected, `Đã từ chối đơn nghỉ phép [${rejected.RequestCode}]!`);
    } catch (error) {
      console.error('[LeaveController.rejectRequest] Error:', error);
      return sendError(res, error.message, error.statusCode || 500, error);
    }
  }

  static async getAllRequests(req, res) {
    try {
      const { departmentId, leaveTypeId, status, search, q } = req.query;
      const data = await LeaveService.getAllRequests({
        departmentId: departmentId || 'ALL',
        leaveTypeId: leaveTypeId || 'ALL',
        status: status || 'ALL',
        search: search || q || ''
      });
      return sendSuccess(res, data, 'Lấy toàn bộ đơn nghỉ phép công ty thành công!');
    } catch (error) {
      console.error('[LeaveController.getAllRequests] Error:', error);
      return sendError(res, error.message, error.statusCode || 500, error);
    }
  }

  static async getColleagues(req, res) {
    try {
      const excludeEmployeeId = await resolveEmployeeId(req, req.query.excludeEmployeeId);
      const { departmentId } = req.query;
      const colleagues = await LeaveService.getColleagues(excludeEmployeeId, departmentId);
      return sendSuccess(res, colleagues, 'Lấy danh sách đồng nghiệp thành công!');
    } catch (error) {
      console.error('[LeaveController.getColleagues] Error:', error);
      return sendError(res, error.message, error.statusCode || 500, error);
    }
  }
}
