const express = require('express');
const crypto = require('node:crypto');
const cors = require('cors');
const helmet = require('helmet');
const swagger = require('swagger-ui-express');
const spec = require('./openapi');
const { ServerConfig, Logger } = require('./config');
const { client } = require('./config/redis');
const { metrics } = require('./services/search-cache');
const limiter = require('./middlewares/rate-limit');
const AppError = require('./utils/errors/app-error');
const db = require('./models');

const app = express();
if (process.env.BEHIND_NGINX === 'true') app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }));
app.use((req, res, next) => {
    if (process.env.INSTANCE_ID) res.set('X-Instance-Id', process.env.INSTANCE_ID);
    const supplied = req.get('X-Request-Id');
    req.requestId = supplied && /^[\w.-]{1,80}$/.test(supplied) ? supplied : crypto.randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    res.on('finish', () => {
        if (req.path !== '/health/live') Logger.info('HTTP request', {
            requestId: req.requestId, method: req.method, status: res.statusCode,
            route: req.route?.path || 'unmatched'
        });
    });
    next();
});
app.use(cors({
    origin: (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
    exposedHeaders: ['X-Request-Id', 'X-Cache-Lookup']
}));
app.use('/api/v1/payments/webhook', express.raw({ type: 'application/json', limit: '4kb', inflate: false }));
app.use(express.json({ limit: '32kb' }));
app.use(express.urlencoded({ extended: false, limit: '32kb' }));

app.get('/health/live', (req, res) => res.json({
    status: 'UP', timestamp: new Date().toISOString(), uptime: process.uptime()
}));

app.get(['/health/ready', '/health'], async (req, res) => {
    const ready = req.path === '/health/ready';
    const timestamp = new Date().toISOString();
    try {
        await db.sequelize.authenticate();
        const { size, available, using, waiting } = db.sequelize.connectionManager.pool;
        res.json(ready ? {
            status: 'READY', database: 'CONNECTED', timestamp, pool: { size, available, using, waiting },
            redis: client?.status || 'disabled', searchCache: metrics
        } : { status: 'UP', database: 'HEALTHY', timestamp, uptime: process.uptime() });
    } catch {
        Logger.error('Readiness probe failed', { requestId: req.requestId });
        res.status(503).json({ status: ready ? 'NOT_READY' : 'DEGRADED',
            database: ready ? 'DISCONNECTED' : 'UNHEALTHY', timestamp });
    }
});

app.get('/openapi.json', (req, res) => res.json(spec));
app.use('/docs', swagger.serve, swagger.setup(spec));
const publicLimit = limiter('public', ServerConfig.PUBLIC_LIMIT, 60000);
app.use(['/api/v1/flights', '/api/v1/airports', '/api/v1/airplanes', '/api/v1/info'],
    (req, res, next) => ['GET', 'HEAD'].includes(req.method) ? publicLimit(req, res, next) : next());
app.use('/api/v1/:resource/:id', (req, res, next) => {
    const { resource, id } = req.params;
    if (['airports', 'airplanes', 'flights', 'bookings'].includes(resource.toLowerCase()) &&
        !(resource.toLowerCase() === 'bookings' && ['pnr', 'sweep-expired'].includes(id.toLowerCase())) &&
        !/^[1-9]\d{0,9}$/.test(id)) return next(new AppError('Invalid resource ID', 400));
    next();
});
app.use('/api', require('./routes'));
app.use((req, res, next) => next(new AppError('Resource not found', 404)));

app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof AppError && err.statusCode === 503) {
        return res.status(503).json({ success: false, message: 'Service unavailable', data: {}, error: {} });
    }
    const known = err instanceof AppError && err.statusCode >= 400 && err.statusCode < 500;
    const status = known ? err.statusCode : [400, 413, 415].includes(err.status) ? err.status : 500;
    if (status === 500) Logger.error('Request failed', { requestId: req.requestId });
    const message = known ? err.message : status === 500 ? 'Internal server error' : 'Invalid request body';
    res.status(status).json({ success: false, message, data: {}, error: { explanation: [message] } });
});

module.exports = app;
