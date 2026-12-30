const { StatusCodes } = require('http-status-codes');
const { BookingService } = require('../services');

async function createBooking(req, res, next) {
    try {
        const result = await BookingService.createBooking({
            flightId: req.body.flightId,
            userId: req.user.id,
            noOfSeats: req.body.noOfSeats,
            idempotency: req.idempotency,
            status: req.body.status,
            passengers: req.body.passengers,
            paymentRequired: req.body.paymentRequired,
            holdDurationMinutes: req.body.holdDurationMinutes
        });

        if (result.lookup) res.setHeader('X-Cache-Lookup', result.lookup);
        return res.status(result.statusCode).json(result.body);
    } catch (error) {
        return next(error);
    }
}

async function confirmBooking(req, res, next) {
    try {
        const booking = await BookingService.confirmBooking({
            bookingId: req.params.id,
            userId: req.user.id,
            role: req.user.role
        });

        return res.status(StatusCodes.OK).json({
            success: true,
            message: 'Successfully confirmed the booking reservation',
            data: booking,
            error: {}
        });
    } catch (error) {
        return next(error);
    }
}

async function cancelBooking(req, res, next) {
    try {
        const booking = await BookingService.cancelBooking({
            bookingId: req.params.id,
            userId: req.user.id,
            role: req.user.role
        });

        return res.status(StatusCodes.OK).json({
            success: true,
            message: 'Successfully cancelled the booking and restored seat inventory',
            data: booking,
            error: {}
        });
    } catch (error) {
        return next(error);
    }
}

async function expireStaleReservations(req, res, next) {
    try {
        const result = await BookingService.expireStaleReservations();
        return res.status(StatusCodes.OK).json({
            success: true,
            message: 'Successfully swept and expired stale reservations',
            data: result,
            error: {}
        });
    } catch (error) {
        return next(error);
    }
}

async function getBooking(req, res, next) {
    try {
        const booking = await BookingService.getBooking(req.params.pnr ?? req.params.id, req.user.id, req.user.role, !!req.params.pnr);

        return res.status(StatusCodes.OK).json({
            success: true,
            message: 'Successfully fetched booking details',
            data: booking,
            error: {}
        });
    } catch (error) {
        return next(error);
    }
}

async function ticket(req, res, next) {
    try {
        const booking = await BookingService.getBooking(req.params.id, req.user.id, req.user.role);
        const pdf = await require('../services/ticket')(booking);
        res.attachment('ticket-' + booking.pnr + '.pdf').send(pdf);
    } catch (error) { next(error); }
}

async function getAllBookings(req, res, next) {
    try {
        const bookings = await BookingService.getAllBookings(req.user.id, req.user.role, req.query);

        return res.status(StatusCodes.OK).json({
            success: true,
            message: 'Successfully fetched bookings list',
            data: bookings,
            error: {}
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    ticket,
    createBooking,
    confirmBooking,
    cancelBooking,
    expireStaleReservations,
    getBooking,
    getAllBookings
};
