const Redis = require('ioredis');
const { REDIS_URL } = require('./server-config');

function connect(url = REDIS_URL) {
    if (!url) return null;
    if (process.env.NODE_ENV === 'test' && !/^redis:\/\/127\.0\.0\.1:\d+$/.test(url)) {
        throw new Error('Use loopback disposable Redis for tests');
    }
    const client = new Redis(url, {
        connectTimeout: 500, commandTimeout: 150, enableOfflineQueue: false,
        maxRetriesPerRequest: 0, autoResendUnfulfilledCommands: false,
        retryStrategy: attempt => Math.min(250 * attempt, 5000)
    });
    // Commands fail fast while reconnecting. Never log connection strings.
    client.on('error', () => {});
    return client;
}

module.exports = { client: connect(), connect };
