import express from 'express';
import { verifyToken } from '../Middlewares/AuthMiddleware.js';
import { requireRole } from '../Middlewares/RoleMiddleware.js';
import { EmployeeController } from '../Controllers/Hr/EmployeeController.js';
import { ContractController } from '../Controllers/Hr/ContractController.js';
import { DepartmentController } from '../Controllers/Hr/DepartmentController.js';
import { RecruitmentController } from '../Controllers/Hr/RecruitmentController.js';
import { ShiftController } from '../Controllers/Hr/ShiftController.js';
import { HrDashboardController } from '../Controllers/Hr/HrDashboardController.js';
import { HrReportsController } from '../Controllers/Hr/HrReportsController.js';

const router = express.Router();

router.use(verifyToken, requireRole('HR', 'Admin'));

router.get('/dashboard', HrDashboardController.getDashboard);
router.get('/reports/summary', HrReportsController.getSummary);
router.get('/reports/export', HrReportsController.export);
router.get('/employees', EmployeeController.getEmployees);
router.get('/employees/:id', EmployeeController.getEmployeeById);
router.post('/employees', EmployeeController.createEmployee);
router.put('/employees/:id', EmployeeController.updateEmployee);
router.delete('/employees/:id', EmployeeController.deleteEmployee);

router.get('/contracts', ContractController.getContracts);
router.get('/contracts/:id', ContractController.getContractById);
router.post('/contracts', ContractController.createContract);
router.put('/contracts/:id', ContractController.updateContract);
router.delete('/contracts/:id', ContractController.deleteContract);

router.get('/departments', DepartmentController.getDepartments);
router.get('/positions', DepartmentController.getPositions);

router.get('/recruitment-jobs', RecruitmentController.getJobs);
router.get('/recruitment-jobs/:id', RecruitmentController.getJobById);
router.post('/recruitment-jobs', RecruitmentController.createJob);
router.put('/recruitment-jobs/:id', RecruitmentController.updateJob);
router.delete('/recruitment-jobs/:id', RecruitmentController.deleteJob);

router.get('/candidates', RecruitmentController.getCandidates);
router.get('/candidates/:id', RecruitmentController.getCandidateById);
router.post('/candidates', RecruitmentController.createCandidate);
router.put('/candidates/:id/stage', RecruitmentController.updateCandidateStage);
router.put('/candidates/:id', RecruitmentController.updateCandidate);
router.post('/candidates/:id/send-email', RecruitmentController.sendCandidateEmail);
router.delete('/candidates/:id', RecruitmentController.deleteCandidate);

router.get('/shifts/schedule', ShiftController.getSchedule);
router.post('/shifts/assign', ShiftController.assignShifts);
router.delete('/shifts/assign/:attendanceId', ShiftController.removeAssignment);
router.get('/shifts', ShiftController.getShifts);
router.post('/shifts', ShiftController.createShift);
router.put('/shifts/:id', ShiftController.updateShift);
router.patch('/shifts/:id/status', ShiftController.toggleShiftStatus);

export default router;
