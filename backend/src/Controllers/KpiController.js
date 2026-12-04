import { KpiModel } from '../Models/KpiModel.js';
import { sendSuccess, sendError } from '../Utils/ResponseHelper.js';

function getDefaultPeriod() {
  const now = new Date();
  const quarter = Math.floor(now.getMonth() / 3) + 1;
  return `Q${quarter}/${now.getFullYear()}`;
}

export class KpiController {
  static async getCriteria(req, res) {
    try {
      const criteria = await KpiModel.getCriteriaConfig();
      return sendSuccess(res, criteria, 'Lấy bộ tiêu chí đánh giá KPI thành công!');
    } catch (error) {
      console.error('[KpiController.getCriteria]', error);
      return sendError(res, error.message || 'Lỗi tải bộ tiêu chí đánh giá', 500);
    }
  }

  static async saveCriteria(req, res) {
    try {
      const { criteria } = req.body || {};
      const saved = await KpiModel.saveCriteriaConfig(criteria);
      return sendSuccess(res, saved, 'Lưu cấu hình bộ tiêu chí & trọng số KPI thành công!');
    } catch (error) {
      console.error('[KpiController.saveCriteria]', error);
      return sendError(res, error.message || 'Lỗi lưu bộ tiêu chí đánh giá', 400);
    }
  }

  static async getTeamEvaluations(req, res) {
    try {
      const periodCode = (req.query.period || getDefaultPeriod()).trim();
      const search = req.query.search || '';
      const data = await KpiModel.getTeamEvaluations({
        periodCode,
        userId: req.user?.userId || req.user?.id || null,
        employeeId: req.user?.employeeId || req.user?.EmployeeId || null,
        departmentId: req.user?.departmentId || req.user?.DepartmentId || null,
        role: req.user?.role || '',
        search
      });
      return sendSuccess(res, data, `Tải bảng đánh giá KPI kỳ ${periodCode} thành công!`);
    } catch (error) {
      console.error('[KpiController.getTeamEvaluations]', error);
      return sendError(res, error.message || 'Lỗi tải danh sách đánh giá KPI nhóm', 500);
    }
  }

  static async saveEvaluation(req, res) {
    try {
      const { employeeId, periodCode, criteriaScores, achievementNote, improvementNote } = req.body || {};
      const result = await KpiModel.saveEvaluation({
        employeeId,
        periodCode: periodCode || getDefaultPeriod(),
        evaluatorUserId: req.user?.userId || req.user?.id || null,
        evaluatorEmployeeId: req.user?.employeeId || req.user?.EmployeeId || null,
        criteriaScores,
        achievementNote,
        improvementNote
      });
      return sendSuccess(res, result, 'Đã lưu kết quả đánh giá KPI vào CSDL!');
    } catch (error) {
      console.error('[KpiController.saveEvaluation]', error);
      return sendError(res, error.message || 'Lỗi lưu đánh giá KPI', 400);
    }
  }

  static async getEmployeeHistory(req, res) {
    try {
      const { employeeId } = req.params;
      const data = await KpiModel.getEmployeeHistory(employeeId);
      return sendSuccess(res, data, 'Lấy lịch sử đánh giá KPI thành công!');
    } catch (error) {
      console.error('[KpiController.getEmployeeHistory]', error);
      return sendError(res, error.message || 'Lỗi tải lịch sử đánh giá KPI', 500);
    }
  }

  static async getMyEvaluations(req, res) {
    try {
      const data = await KpiModel.getMyEvaluations({
        userId: req.user?.userId || req.user?.id || null,
        employeeId: req.user?.employeeId || req.user?.EmployeeId || null,
        employeeCode: req.user?.employeeCode || req.user?.EmployeeCode || null
      });
      return sendSuccess(res, data, 'Lấy kết quả đánh giá KPI cá nhân thành công!');
    } catch (error) {
      console.error('[KpiController.getMyEvaluations]', error);
      return sendError(res, error.message || 'Lỗi tải kết quả đánh giá KPI cá nhân', 500);
    }
  }
}
