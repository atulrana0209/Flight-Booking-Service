require('dotenv').config();

function integer(name, fallback, max = 1000000) {
    const value = Number(process.env[name] ?? fallback);
    if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`Invalid ${name}`);
    return value;
}

module.exports = {
    PORT: integer('PORT', 3000, 65535),
    NODE_ENV: process.env.NODE_ENV || 'development',
    JWT_SECRET: process.env.JWT_SECRET,
    JWT_EXPIRY: process.env.JWT_EXPIRY || '1d',
    SWEEP_INTERVAL_MS: integer('SWEEP_INTERVAL_MS', 30000, 86400000),
    SWEEP_BATCH_SIZE: integer('SWEEP_BATCH_SIZE', 100, 1000),
    MAX_HOLD_MINUTES: integer('MAX_HOLD_MINUTES', 30, 1440),
    SEARCH_TTL_SECONDS: integer('SEARCH_TTL_SECONDS', 30, 300),
    AUTH_LIMIT: integer('AUTH_LIMIT', 100),
    PUBLIC_LIMIT: integer('PUBLIC_LIMIT', 300),
    REDIS_URL: process.env.NODE_ENV === 'test' ? process.env.REDIS_TEST_URL : process.env.REDIS_URL,
    validateRuntime() {
        if (this.NODE_ENV === 'production' && (!process.env.PORT || !process.env.DB_HOST)) {
            throw new Error('Set PORT and DB_HOST in production');
        }
        if (!this.JWT_SECRET || Buffer.byteLength(this.JWT_SECRET) < 32) throw new Error('Set JWT_SECRET to at least 32 random bytes');
        if (this.NODE_ENV !== 'test' && (!process.env.DB_USER || !process.env.DB_PASSWORD || !process.env.DB_NAME)) {
            throw new Error('Set DB_USER, DB_PASSWORD and DB_NAME');
        }
    }
};
