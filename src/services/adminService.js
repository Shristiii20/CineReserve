// Small admin-wide queries: dashboard numbers and the audit log viewer.

const statsRepository = require('../repositories/statsRepository');
const auditRepository = require('../repositories/auditRepository');

function getOverview() {
  return statsRepository.getAdminOverview();
}

async function listAuditLogs({ entityType, action, page = 1, limit = 20 } = {}) {
  const { logs, total } = await auditRepository.list(
    { entityType, action },
    { limit, offset: (page - 1) * limit }
  );
  return {
    logs,
    pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
  };
}

module.exports = { getOverview, listAuditLogs };