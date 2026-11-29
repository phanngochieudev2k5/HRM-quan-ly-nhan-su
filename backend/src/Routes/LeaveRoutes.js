import express from 'express';
import { LeaveController } from '../Controllers/LeaveController.js';
import { verifyToken } from '../Middlewares/AuthMiddleware.js';
import { requireRole } from '../Middlewares/RoleMiddleware.js';

const router = express.Router();

router.get('/types', LeaveController.getLeaveTypes);
router.get('/quota/:employeeId', verifyToken, LeaveController.getQuota);
router.get('/colleagues', verifyToken, LeaveController.getColleagues);

router.get('/my-requests', verifyToken, LeaveController.getMyRequests);
router.post('/', verifyToken, LeaveController.createRequest);
router.patch('/:id/cancel', verifyToken, LeaveController.cancelRequest);

router.get('/team', verifyToken, requireRole('Manager', 'Admin', 'HR'), LeaveController.getTeamRequests);

router.patch('/:id/approve', verifyToken, requireRole('Manager', 'HR', 'Admin'), LeaveController.approveRequest);
router.patch('/:id/reject', verifyToken, requireRole('Manager', 'HR', 'Admin'), LeaveController.rejectRequest);

router.get('/all', verifyToken, requireRole('HR', 'Admin'), LeaveController.getAllRequests);

export default router;
