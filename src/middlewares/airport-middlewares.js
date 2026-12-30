const AppError = require('../utils/errors/app-error');

function validateCreateRequest(req, res, next) {
    const { name, cityId, code, address } = req.body;
    if (typeof name !== 'string' || !name.trim() || name.length > 255 ||
        !Number.isSafeInteger(cityId) || cityId < 1 ||
        typeof code !== 'string' || !/^[A-Za-z0-9]{2,8}$/.test(code) ||
        (address != null && (typeof address !== 'string' || address.length > 255))) {
        return next(new AppError('Invalid airport details', 400));
    }
    next();
}

module.exports = { validateCreateRequest };
