const { rateLimit, MemoryStore } = require('express-rate-limit');
const { client } = require('../config/redis');

const increment = `
    local count = redis.call('INCR', KEYS[1])
    if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
    return {count, redis.call('PTTL', KEYS[1])}
`;

function limiter(scope, limit, windowMs, redis = client) {
    const local = new MemoryStore();
    const prefix = 'limit:' + scope + ':';
    return rateLimit({
        limit, windowMs, standardHeaders: true, legacyHeaders: false,
        message: { success: false, message: 'Too many requests', data: {}, error: { explanation: ['Rate limit exceeded'] } },
        store: {
            init: options => local.init(options),
            async increment(key) {
                if (redis) {
                    try {
                        const [totalHits, ttl] = await redis.eval(increment, 1, prefix + key, windowMs);
                        return { totalHits, resetTime: new Date(Date.now() + ttl) };
                    } catch {
                        // A degraded instance still enforces its own window.
                    }
                }
                return local.increment(key);
            },
            // All attempts count. No skipSuccessfulRequests or skipFailedRequests.
            async decrement(key) {
                if (redis) await redis.decr(prefix + key);
                else await local.decrement(key);
            },
            async resetKey(key) {
                await local.resetKey(key);
                if (redis) await redis.del(prefix + key);
            },
            shutdown: () => local.shutdown()
        }
    });
}

module.exports = limiter;
