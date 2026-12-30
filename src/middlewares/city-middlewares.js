const AppError = require('../utils/errors/app-error');

function validateCreateRequest(req, res, next) {
    const { name } = req.body;
    if (typeof name !== 'string' || !name.trim() || name.length > 255) {
        return next(new AppError('Invalid city details', 400));
    }
    next();
}

module.exports = { validateCreateRequest };
