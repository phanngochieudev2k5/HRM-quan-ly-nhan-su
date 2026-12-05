import { HrDashboardService } from '../../Services/HrDashboardService.js';
import { sendError, sendSuccess } from '../../Utils/ResponseHelper.js';

export class HrDashboardController {
  static async getDashboard(req, res) {
    const month = req.query.month === undefined
      ? new Date().getMonth() + 1
      : Number(req.query.month);
    const year = req.query.year === undefined
      ? new Date().getFullYear()
      : Number(req.query.year);
    const departmentId = req.query.departmentId && req.query.departmentId !== 'all'
      ? Number(req.query.departmentId)
      : null;

    if (!Number.isInteger(month) || month < 1 || month > 12
      || !Number.isInteger(year) || year < 2000 || year > 2100
      || (departmentId !== null && (!Number.isInteger(departmentId) || departmentId < 1))) {
      return sendError(res, 'Tham số tháng, năm hoặc phòng ban không hợp lệ.', 400);
    }

    try {
      const dashboard = await HrDashboardService.getDashboard({ month, year, departmentId });
      return sendSuccess(res, dashboard, 'Lấy dữ liệu dashboard nhân sự thành công.');
    } catch (error) {
      console.error('[HrDashboardController.getDashboard] Error:', error);
      return sendError(res, 'Không thể tải dữ liệu dashboard nhân sự.', 500, error);
    }
  }
}
