const { createHmac, timingSafeEqual } = require('node:crypto');
const AppError = require('../utils/errors/app-error');

function requireProvider() {
    const secret = process.env.MOCK_WEBHOOK_SECRET;
    if (!secret || Buffer.byteLength(secret) < 32) throw new AppError('Mock provider unavailable', 503);
    return secret;
}

function sign(body) {
    return createHmac('sha256', requireProvider()).update(body).digest('hex');
}

function verify(body, signature) {
    if (!Buffer.isBuffer(body) || !/^[a-f0-9]{64}$/.test(signature || '') ||
        !timingSafeEqual(Buffer.from(sign(body), 'hex'), Buffer.from(signature, 'hex'))) {
        throw new AppError('Invalid provider signature', 401);
    }
    let result;
    try { result = JSON.parse(body.toString()); } catch { throw new AppError('Invalid callback JSON', 400); }
    if (!result || Object.keys(result).sort().join() !== 'amountMinor,currency,outcome,reference') {
        throw new AppError('Unexpected callback fields', 400);
    }
    return result;
}

module.exports = { sign, verify, requireProvider };
