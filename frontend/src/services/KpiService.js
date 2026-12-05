import ApiClient from './ApiClient';

export const KpiService = {
  async getCriteria() {
    const res = await ApiClient.get('/kpi/criteria');
    return res.data;
  },

  async saveCriteria(criteria) {
    const res = await ApiClient.put('/kpi/criteria', { criteria });
    return res.data;
  },

  async getTeamEvaluations({ period, search } = {}) {
    const query = new URLSearchParams();
    if (period) query.append('period', period);
    if (search) query.append('search', search);
    const qs = query.toString();
    const res = await ApiClient.get(qs ? `/kpi/team?${qs}` : '/kpi/team');
    return res.data;
  },

  async saveEvaluation(payload) {
    const res = await ApiClient.post('/kpi/evaluate', payload);
    return res.data;
  },

  async getEmployeeHistory(employeeId) {
    const res = await ApiClient.get(`/kpi/history/${employeeId}`);
    return res.data;
  },

  async getMyEvaluations() {
    const res = await ApiClient.get('/kpi/my');
    return res.data;
  }
};

export default KpiService;
