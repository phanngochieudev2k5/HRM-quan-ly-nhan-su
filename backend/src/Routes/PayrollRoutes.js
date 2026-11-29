import express from 'express';
import { verifyToken } from '../Middlewares/AuthMiddleware.js';
import { requireRole } from '../Middlewares/RoleMiddleware.js';
import { PayrollController } from '../Controllers/PayrollController.js';

const router = express.Router();

router.use(verifyToken);

// Mọi nhân viên đều có thể xem phiếu lương cá nhân, kỳ lương & gửi phản hồi tới Kế toán
router.get('/my-payslip', PayrollController.getMyPayslip);
router.get('/my-periods', PayrollController.getMyPeriods);
router.post('/feedback', PayrollController.submitFeedback);
router.get('/my-feedbacks', PayrollController.getMyFeedbacks);

// Các thao tác tính toán, chốt bảng lương & xử lý phản hồi dành cho Finance / Admin / HR
router.get('/feedbacks', requireRole('Finance', 'Admin', 'HR'), PayrollController.getAllFeedbacks);
router.put('/feedback/:id/resolve', requireRole('Finance', 'Admin', 'HR'), PayrollController.resolveFeedback);

// Các thao tác tính toán & chốt bảng lương dành cho Finance / Admin / HR (US-28)
router.get('/periods', requireRole('Finance', 'Admin', 'HR'), PayrollController.getPeriods);
router.get('/config', requireRole('Finance', 'Admin', 'HR'), PayrollController.getConfig);
router.put('/config', requireRole('Finance', 'Admin', 'HR'), PayrollController.updateConfig);
router.get('/preview', requireRole('Finance', 'Admin', 'HR'), PayrollController.getPayrollPreview);
router.post('/calculate', requireRole('Finance', 'Admin', 'HR'), PayrollController.calculateAndSaveDraft);
router.put('/adjustment', requireRole('Finance', 'Admin', 'HR'), PayrollController.saveAdjustment);
router.post('/lock', requireRole('Finance', 'Admin', 'HR'), PayrollController.lockPeriod);
router.post('/unlock', requireRole('Finance', 'Admin', 'HR'), PayrollController.unlockPeriod);
router.get('/reports', requireRole('Finance', 'Admin', 'HR'), PayrollController.getReports);

// US-27: Quản lý thành phần lương (Gross/Net, phụ cấp, giảm trừ, BHXH)
router.post('/periods', requireRole('Finance', 'Admin'), PayrollController.createPeriod);
router.delete('/periods/:periodId', requireRole('Finance', 'Admin'), PayrollController.deletePeriod);
router.patch('/periods/:periodId/lock', requireRole('Finance', 'Admin'), PayrollController.togglePeriodLockById);
router.get('/details', requireRole('Finance', 'Admin', 'HR'), PayrollController.getPayrollDetails);
router.post('/calculate/:periodId', requireRole('Finance', 'Admin'), PayrollController.calculatePeriodById);
router.put('/details/:detailId', requireRole('Finance', 'Admin'), PayrollController.updatePayrollDetail);
router.get('/departments', requireRole('Finance', 'Admin', 'HR'), PayrollController.getDepartments);

export default router;
