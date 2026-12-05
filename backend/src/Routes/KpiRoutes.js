import express from 'express';
import { verifyToken } from '../Middlewares/AuthMiddleware.js';
import { requireRole } from '../Middlewares/RoleMiddleware.js';
import { KpiController } from '../Controllers/KpiController.js';

const router = express.Router();

router.use(verifyToken);

// Nhân viên xem kết quả đánh giá KPI cá nhân
router.get('/my', KpiController.getMyEvaluations);

// Các thao tác cấu hình tiêu chí & chấm điểm KPI dành cho Manager / Admin / HR
router.get('/criteria', requireRole('Manager', 'Admin', 'HR'), KpiController.getCriteria);
router.put('/criteria', requireRole('Manager', 'Admin', 'HR'), KpiController.saveCriteria);
router.get('/team', requireRole('Manager', 'Admin', 'HR'), KpiController.getTeamEvaluations);
router.post('/evaluate', requireRole('Manager', 'Admin', 'HR'), KpiController.saveEvaluation);
router.get('/history/:employeeId', requireRole('Manager', 'Admin', 'HR'), KpiController.getEmployeeHistory);

export default router;
