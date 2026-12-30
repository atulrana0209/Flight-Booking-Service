const AppError = require('../utils/errors/app-error');

function validateCreateRequest(req, res, next) {
    const { modelNumber, capacity } = req.body;
    if (typeof modelNumber !== 'string' || !modelNumber.trim() || modelNumber.length > 255 ||
        !Number.isSafeInteger(capacity) || capacity < 1 || capacity > 1000) {
        return next(new AppError('Invalid airplane details', 400));
    }
    next();
}

module.exports = { validateCreateRequest };
