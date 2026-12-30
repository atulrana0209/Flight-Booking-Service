const AppError = require('../utils/errors/app-error');

function validateCreateRequest(req, res, next) {
    const { flightNumber, airplaneId, departureAirportId, arrivalAirportId, departureTime,
        arrivalTime, totalSeats, price, boardingGate } = req.body;
    if (departureAirportId && departureAirportId === arrivalAirportId) return next(new AppError("Departure and arrival airports cannot be the same", 400));
    if (![flightNumber, departureAirportId, arrivalAirportId].every(value =>
        typeof value === 'string' && /^[\w-]{1,32}$/.test(value)) ||
        ![price, totalSeats, airplaneId].every(value => Number.isSafeInteger(value) && value > 0) ||
        ![departureTime, arrivalTime].every(value => typeof value === 'string' && Number.isFinite(Date.parse(value))) ||
        Date.parse(arrivalTime) <= Date.parse(departureTime) ||
        (boardingGate != null && typeof boardingGate !== 'string')) {
        return next(new AppError('Invalid flight details', 400));
    }
    next();
}

function validateUpdateSeatsRequest(req, res, next) {
    if (!Number.isSafeInteger(req.body.seats) || req.body.seats <= 0) {
        return next(new AppError('Seats must be a positive integer', 400));
    }
    next();
}

module.exports = { validateCreateRequest, validateUpdateSeatsRequest };
