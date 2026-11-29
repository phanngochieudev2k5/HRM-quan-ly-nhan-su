import ApiClient from './ApiClient';

export const LeaveService = {
  async getLeaveTypes() {
    return await ApiClient.get('/leaves/types');
  },

  async getQuota(employeeId, year) {
    const query = year ? `?year=${year}` : '';
    return await ApiClient.get(`/leaves/quota/${employeeId}${query}`);
  },

  async getMyRequests(employeeId, year) {
    const params = new URLSearchParams();
    if (employeeId) params.append('employeeId', employeeId);
    if (year) params.append('year', year);
    const queryString = params.toString() ? `?${params.toString()}` : '';
    return await ApiClient.get(`/leaves/my-requests${queryString}`);
  },

  async createRequest(payload) {
    return await ApiClient.post('/leaves', payload);
  },

  async cancelRequest(requestId, employeeId) {
    return await ApiClient.patch(`/leaves/${requestId}/cancel`, { employeeId });
  },

  async getTeamRequests(managerId, status = 'ALL', search = '') {
    const params = new URLSearchParams();
    if (managerId) params.append('managerId', managerId);
    if (status && status !== 'ALL') params.append('status', status);
    if (search) params.append('search', search);
    const queryString = params.toString() ? `?${params.toString()}` : '';
    return await ApiClient.get(`/leaves/team${queryString}`);
  },

  async approveRequest(requestId, approverEmployeeId, responseNote = '') {
    return await ApiClient.patch(`/leaves/${requestId}/approve`, {
      approverEmployeeId,
      responseNote
    });
  },

  async rejectRequest(requestId, approverEmployeeId, responseNote = '') {
    return await ApiClient.patch(`/leaves/${requestId}/reject`, {
      approverEmployeeId,
      responseNote
    });
  },

  async getAllRequests({ departmentId = 'ALL', leaveTypeId = 'ALL', status = 'ALL', search = '' } = {}) {
    const params = new URLSearchParams();
    if (departmentId && departmentId !== 'ALL') params.append('departmentId', departmentId);
    if (leaveTypeId && leaveTypeId !== 'ALL') params.append('leaveTypeId', leaveTypeId);
    if (status && status !== 'ALL') params.append('status', status);
    if (search) params.append('search', search);
    const queryString = params.toString() ? `?${params.toString()}` : '';
    return await ApiClient.get(`/leaves/all${queryString}`);
  },

  async getColleagues(excludeEmployeeId, departmentId) {
    const params = new URLSearchParams();
    if (excludeEmployeeId) params.append('excludeEmployeeId', excludeEmployeeId);
    if (departmentId && departmentId !== 'ALL') params.append('departmentId', departmentId);
    const queryString = params.toString() ? `?${params.toString()}` : '';
    return await ApiClient.get(`/leaves/colleagues${queryString}`);
  }
};

export default LeaveService;
