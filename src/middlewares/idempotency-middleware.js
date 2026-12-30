const AppError = require('../utils/errors/app-error');
const crypto = require('crypto');
const { StatusCodes } = require('http-status-codes');
const { IdempotencyRepository } = require('../repositories');

const idempotency = new IdempotencyRepository();

async function handleIdempotency(req, res, next) {
    const key = req.headers['idempotency-key'];
    if (!key) return next();

    if (key.length > 255 || req.originalUrl.length > 255) return next(new AppError('Invalid idempotency key or URL', 400));
    const userId = req.user.id;
    const endpoint = req.originalUrl;
    const requestHash = crypto.createHash('sha256')
        .update(`${endpoint}:${userId}:${JSON.stringify(req.body || {})}`)
        .digest('hex');

    try {
        const record = await idempotency.register({ key, userId, endpoint, requestHash });
        if (record.requestHash !== requestHash || record.endpoint !== endpoint) {
            return res.status(StatusCodes.UNPROCESSABLE_ENTITY).json({
                success: false,
                message: 'Idempotency key was already used with a different request payload',
                data: {},
                error: { explanation: ['Idempotency-Key mismatch: payload differs from original request'] }
            });
        }
        req.idempotency = { id: record.id, key, requestHash };
    } catch (error) {
        return next(error);
    }
    next();
}

module.exports = { handleIdempotency };
