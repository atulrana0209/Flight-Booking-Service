const AppError = require('../utils/errors/app-error');

function validateCreateBookingRequest(req, res, next) {
    const { flightId, noOfSeats = 1 } = req.body;
    if (!Number.isSafeInteger(flightId) || flightId <= 0 || !Number.isSafeInteger(noOfSeats) || noOfSeats <= 0) {
        return next(new AppError('flightId and noOfSeats must be positive integers', 400));
    }
    next();
}

module.exports = { validateCreateBookingRequest };
