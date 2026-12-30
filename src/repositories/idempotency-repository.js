const { UniqueConstraintError } = require('sequelize');
const { StatusCodes } = require('http-status-codes');
const { IdempotencyKey, Booking } = require('../models');
const AppError = require('../utils/errors/app-error');

class IdempotencyRepository {
    // Registration binds the fingerprint across rollbacks. Only the transaction
    // holding the row lock may process a booking, regardless of who registered it.
    async register({ userId, key, endpoint, requestHash }) {
        const where = { userId, key };
        const existing = await IdempotencyKey.findOne({ where });
        if (existing) return existing;

        // Never attach a new fingerprint to a historical booking without a key record.
        const orphan = await Booking.findOne({ where: { userId, idempotencyKey: key } });
        if (!orphan) {
            try {
                return await IdempotencyKey.create({ ...where, endpoint, requestHash });
            } catch (error) {
                if (!(error instanceof UniqueConstraintError && error.fields.uq_idempotency_user_key)) {
                    throw error;
                }
            }
        }

        // A concurrent registration may have committed since our first read.
        const winner = await IdempotencyKey.findOne({ where });
        if (!winner) {
            throw new AppError('Cannot verify the original booking request', StatusCodes.CONFLICT);
        }
        return winner;
    }

    async lock({ id, userId, key }, transaction) {
        try {
            // Sequelize 6 has no NOWAIT option for MySQL locking reads.
            return await IdempotencyKey.sequelize.query(
                'SELECT * FROM IdempotencyKeys WHERE id = $1 AND userId = $2 AND `key` = $3 FOR UPDATE NOWAIT',
                { bind: [id, userId, key], model: IdempotencyKey, plain: true, transaction }
            );
        } catch (error) {
            // The pinned mysql2 version only exposes the number for ER_LOCK_NOWAIT.
            if (error.parent?.errno !== 3572) throw error;
            throw new AppError('A request with this Idempotency-Key is currently being processed', StatusCodes.CONFLICT);
        }
    }
}

module.exports = IdempotencyRepository;
