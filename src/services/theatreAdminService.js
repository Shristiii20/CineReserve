// Business rules for approving or rejecting theatres.
//
// One transaction does three things: change the status, write the audit-log entry, and
// notify the theatre's owner. If any of them fails, none of them happens.

const db = require('../config/database');
const AppError = require('../utils/AppError');
const theatreRepository = require('../repositories/theatreRepository');
const auditRepository = require('../repositories/auditRepository');
const notificationRepository = require('../repositories/notificationRepository');

const DEFAULT_LIMIT = 20;

async function listTheatres(query = {}) {
  const page = query.page || 1;
  const limit = query.limit || DEFAULT_LIMIT;

  const { theatres, total } = await theatreRepository.listForAdmin(
    { status: query.status },
    { limit, offset: (page - 1) * limit }
  );

  return {
    theatres,
    pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    applied: { status: query.status },
  };
}

async function setApproval(theatreId, target, { reason = null, context }) {
  return db.withTransaction(async (client) => {
    const theatre = await theatreRepository.findByIdForUpdate(theatreId, client);
    if (!theatre) {
      throw new AppError('Theatre not found.', 404);
    }

    // Doing the same thing twice is a conflict, not a silent success: it usually means
    // another admin already handled it.
    if (theatre.approvalStatus === target) {
      throw new AppError(`This theatre is already ${target.toLowerCase()}.`, 409);
    }

    await theatreRepository.setApprovalStatus(theatreId, target, client);

    const approved = target === 'APPROVED';

    await auditRepository.record(
      {
        actorId: context.actorId,
        action: approved ? 'THEATRE_APPROVED' : 'THEATRE_REJECTED',
        entityType: 'theatre',
        entityId: theatreId,
        details: { name: theatre.name, from: theatre.approvalStatus, to: target, reason },
        ipAddress: context.ip,
      },
      client
    );

    await notificationRepository.create(
      {
        userId: theatre.ownerId,
        type: approved ? 'THEATRE_APPROVED' : 'THEATRE_REJECTED',
        title: approved ? 'Your theatre was approved' : 'Your theatre was not approved',
        body: approved
          ? `${theatre.name} is now live on CineReserve. You can schedule shows.`
          : `${theatre.name} was not approved.${reason ? ` Reason: ${reason}` : ''}`,
        data: { theatreId },
      },
      client
    );

    return { id: theatreId, name: theatre.name, approvalStatus: target };
  });
}

const approveTheatre = (theatreId, context) => setApproval(theatreId, 'APPROVED', { context });
const rejectTheatre = (theatreId, reason, context) => setApproval(theatreId, 'REJECTED', { reason, context });

module.exports = { listTheatres, approveTheatre, rejectTheatre };