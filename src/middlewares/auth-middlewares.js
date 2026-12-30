const { StatusCodes } = require('http-status-codes');
const jwt = require('jsonwebtoken');
const limiter = require('./rate-limit');

const { ServerConfig } = require('../config');
const { User } = require('../models');
const AppError = require('../utils/errors/app-error');


const authLimiter = limiter('auth', ServerConfig.AUTH_LIMIT, 15 * 60000);

function validateAuthRequest(req, res, next) {
    const { email, password, name } = req.body;
    if (typeof email !== 'string' || email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ||
        typeof password !== 'string' || !password || Buffer.byteLength(password) > 72 ||
        (req.route.path === '/signup' && (password.length < 8 || typeof name !== 'string' || !name.trim() || name.length > 100))) {
        return next(new AppError('Invalid email, password or name', StatusCodes.BAD_REQUEST));
    }
    next();
}

async function authenticate(req, res, next) {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(StatusCodes.UNAUTHORIZED).json({
                success: false,
                message: 'Authentication token missing or malformed',
                data: {},
                error: { explanation: ['Bearer token must be provided in Authorization header'] }
            });
        }

        const token = authHeader.split(' ')[1];
        let decoded;
        try {
            decoded = jwt.verify(token, ServerConfig.JWT_SECRET, { algorithms: ['HS256'] });
        } catch (jwtError) {
            return res.status(StatusCodes.UNAUTHORIZED).json({
                success: false,
                message: 'Invalid or expired token',
                data: {},
                error: { explanation: ['Invalid token'] }
            });
        }

        if (!Number.isSafeInteger(decoded.id) || decoded.id <= 0) return next(new AppError('Invalid token', 401));
        const user = await User.findByPk(decoded.id, { attributes: ['id', 'name', 'email', 'role'] });
        if (!user) {
            return res.status(StatusCodes.UNAUTHORIZED).json({
                success: false,
                message: 'User belonging to this token no longer exists',
                data: {},
                error: { explanation: ['User not found'] }
            });
        }

        req.user = {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role
        };

        next();
    } catch (error) {
        return next(error.statusCode === 404 ? new AppError('Invalid token', 401) : error);
    }
}

function authorize(...allowedRoles) {
    return (req, res, next) => {
        if (!req.user || !allowedRoles.includes(req.user.role)) {
            return res.status(StatusCodes.FORBIDDEN).json({
                success: false,
                message: 'You do not have permission to perform this action',
                data: {},
                error: { explanation: ['Access denied: insufficient privileges'] }
            });
        }
        next();
    };
}

module.exports = {
    authLimiter,
    validateAuthRequest,
    authenticate,
    authorize
};
