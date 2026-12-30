const { withBooking, transition, recordEvent } = require('./booking-lifecycle');
const { invalidate } = require('./search-cache');
const { StatusCodes } = require('http-status-codes');
const { ServerConfig, Logger } = require('../config');
const { Op, UniqueConstraintError } = require('sequelize');
const { Booking, Flight } = require('../models');
const { BookingRepository, IdempotencyRepository } = require('../repositories');
const AppError = require('../utils/errors/app-error');
const { Enums } = require('../utils/common');
const { executeWithRetry } = require('../utils/helpers/transaction-helper');

const idempotencyRepository = new IdempotencyRepository();
const bookingRepository = new BookingRepository();
const { PENDING, CONFIRMED, CANCELLED, EXPIRED } = Enums.BOOKING_STATUS;

function passengerList(passengers, seats, legacy) {
    if (legacy && passengers === undefined) return null;
    if (!Array.isArray(passengers) || passengers.length !== seats) {
        throw new AppError('Provide one passenger per seat', 400);
    }
    return passengers.map(person => {
        // The ticket uses a standard PDF font with Western European coverage.
        const name = person?.name;
        if (typeof name !== 'string' || Object.keys(person).length !== 1 ||
            !/^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ .’'-]{0,79}$/.test(name.trim())) {
            throw new AppError('Provide only a passenger name (1–80 Latin characters)', 400);
        }
        return { name: name.trim() };
    });
}

async function insertBooking(values, transaction) {
    // InnoDB rolls back just the duplicate INSERT. Never repeat the seat decrement.
    for (let attempt = 1; ; attempt++) {
        try {
            return await Booking.create(values, { transaction });
        } catch (error) {
            if (!(error instanceof UniqueConstraintError) || !error.fields.uq_booking_pnr || attempt >= 3) throw error;
        }
    }
}

async function createBooking(data) {
    const flightId = Number(data.flightId);
    const userId = Number(data.userId);
    const legacy = process.env.PAYMENT_MODE === 'legacy';
    if (data.paymentRequired !== undefined && typeof data.paymentRequired !== 'boolean') {
        throw new AppError('Invalid payment option', 400);
    }
    const paymentRequired = !legacy || data.paymentRequired === true;
    const { noOfSeats = 1, idempotency,
        status = paymentRequired ? PENDING : CONFIRMED,
        holdDurationMinutes = Math.min(10, ServerConfig.MAX_HOLD_MINUTES) } = data;
    if ((paymentRequired && status !== PENDING) || ![PENDING, CONFIRMED].includes(status)) {
        throw new AppError('Initial status must be PENDING or CONFIRMED', StatusCodes.BAD_REQUEST);
    }
    if (paymentRequired) require('./mock-provider').requireProvider();
    if (status === PENDING && (!Number.isSafeInteger(holdDurationMinutes) || holdDurationMinutes <= 0 ||
        holdDurationMinutes > ServerConfig.MAX_HOLD_MINUTES)) {
        throw new AppError('Invalid reservation duration', StatusCodes.BAD_REQUEST);
    }

    if (!flightId || isNaN(flightId)) {
        throw new AppError('A valid flightId must be provided', StatusCodes.BAD_REQUEST);
    }
    if (!userId || isNaN(userId)) {
        throw new AppError('A valid userId must be provided', StatusCodes.BAD_REQUEST);
    }
    if (noOfSeats <= 0 || !Number.isInteger(noOfSeats)) {
        throw new AppError('Number of seats must be a positive integer', StatusCodes.BAD_REQUEST);
    }

    const passengers = passengerList(data.passengers, noOfSeats, legacy);
    const expiresAt = status === PENDING
        ? new Date(Date.now() + holdDurationMinutes * 60 * 1000)
        : null;

    async function reserve(transaction) {
        // Row-level lock on flight to serialize concurrent booking attempts
        const flight = await Flight.findByPk(flightId, {
            transaction,
            lock: transaction.LOCK.UPDATE
        });

        if (!flight) {
            throw new AppError('The flight you requested does not exist', StatusCodes.NOT_FOUND);
        }

        if (flight.totalSeats < noOfSeats) {
            throw new AppError('Insufficient seats available on this flight', StatusCodes.BAD_REQUEST);
        }

        const totalCost = flight.price * noOfSeats;

        // Decrement seats inside the transaction
        transaction.afterCommit(invalidate);
        await flight.decrement('totalSeats', {
            by: noOfSeats,
            transaction
        });

        const booking = await insertBooking({
            passengers,
            paymentRequired,
            flightId,
            userId,
            noOfSeats,
            totalCost,
            status,
            idempotencyKey: idempotency?.key || null,
            expiresAt
        }, transaction);
        if (status === CONFIRMED) await recordEvent(transaction, booking.id, 'booking.confirmed');
        return booking;
    }

    if (!idempotency) {
        return executeWithRetry(async transaction => bookingResult(await reserve(transaction)));
    }

    const scope = { ...idempotency, userId };
    try {
        return await executeWithRetry(transaction => processKey(scope, transaction, reserve));
    } catch (error) {
        if (!(error instanceof UniqueConstraintError && error.fields.uq_bookings_user_key)) throw error;
        // The losing transaction (including its decrement) has rolled back.
        // Only replay a verified, committed winner in a fresh transaction.
        return executeWithRetry(transaction => processKey(scope, transaction));
    }
}

function bookingResult(booking, lookup) {
    return {
        statusCode: StatusCodes.CREATED,
        body: { success: true, message: 'Successfully booked the flight', data: booking, error: {} },
        lookup
    };
}

async function processKey(scope, transaction, reserve) {
    const record = await idempotencyRepository.lock(scope, transaction);
    if (!record || record.requestHash !== scope.requestHash) {
        throw new AppError('Cannot verify the original booking request', StatusCodes.CONFLICT);
    }
    if (record.status === 'RESOLVED') {
        const body = record.responseBody;
        if (body?.data?.userId !== scope.userId || body.data.id !== record.bookingId) {
            throw new AppError('Cannot verify the original booking result', StatusCodes.CONFLICT);
        }
        return { statusCode: record.responseStatusCode, body, lookup: 'HIT' };
    }

    // A legacy writer could commit the booking before saving its response.
    const committed = await Booking.findOne({
        where: { userId: scope.userId, idempotencyKey: scope.key },
        transaction
    });
    if (!committed && !reserve) {
        throw new AppError('Cannot verify the committed booking', StatusCodes.CONFLICT);
    }
    const booking = committed || await reserve(transaction);
    const result = bookingResult(booking, committed ? 'RECOVERED' : undefined);
    await record.update({
        status: 'RESOLVED',
        bookingId: booking.id,
        responseStatusCode: result.statusCode,
        responseBody: result.body
    }, { transaction });
    return result;
}

// Read the target without locking, then lock flight before booking and recheck
// both ownership and state. A racing command cannot reuse a stale PENDING state.
async function changeBooking({ bookingId, userId, role }, action) {
    const result = await withBooking(Number(bookingId), async context => {
        const { booking, snapshot, due } = context;
        if (action !== 'expire' && role !== Enums.USER_ROLES.ADMIN && booking.userId !== userId) {
            throw new AppError(`You are not authorized to ${action} this booking`, StatusCodes.FORBIDDEN);
        }

        if (action === 'expire' && !due) return null;
        if (action === 'confirm' && booking.status === CONFIRMED) return booking;
        if (![PENDING, CONFIRMED].includes(booking.status)) {
            throw new AppError(`Booking is already ${booking.status.toLowerCase()}`, StatusCodes.BAD_REQUEST);
        }
        if (booking.status !== snapshot.status) {
            throw new AppError('Booking state changed. Reload before retrying', StatusCodes.BAD_REQUEST);
        }

        if (action === 'confirm' && !due) {
            if (process.env.PAYMENT_MODE !== 'legacy' && !booking.paymentRequired) {
                throw new AppError('Legacy confirmation disabled', 409);
            }
            if (!booking.expiresAt) throw new AppError('Missing reservation deadline', StatusCodes.BAD_REQUEST);
            return transition(context, CONFIRMED);
        }
        return transition(context, action === 'cancel' ? CANCELLED : EXPIRED);
    });

    // A late confirmation reports failure only after the release commits.
    if (action === 'confirm' && result.status === EXPIRED) {
        throw new AppError('Reservation has expired and seats have been released', StatusCodes.BAD_REQUEST);
    }
    return result;
}

function confirmBooking(data) {
    return changeBooking(data, 'confirm');
}

function cancelBooking(data) {
    return changeBooking(data, 'cancel');
}

async function expireStaleReservations() {
    const candidates = await Booking.findAll({
        attributes: ['id'],
        order: [['expiresAt', 'ASC'], ['id', 'ASC']],
        limit: ServerConfig.SWEEP_BATCH_SIZE,
        where: { status: PENDING, expiresAt: { [Op.lte]: new Date() } }
    });
    let expiredCount = 0;
    for (const { id } of candidates) {
        try {
            const expired = await changeBooking({ bookingId: id }, 'expire');
            if (expired) expiredCount++;
        } catch (error) {
            Logger.error('Reservation release failed', { bookingId: id });
        }
    }
    return { expiredCount, scanned: candidates.length };
}

async function getBooking(bookingId, userId, role, byPnr = false) {
    const id = byPnr ? bookingId.toUpperCase() : Number(bookingId);
    if (byPnr ? !/^[A-Z0-9]{12}$/.test(id) : !Number.isSafeInteger(id) || id < 1) {
        throw new AppError('Invalid booking ID provided', StatusCodes.BAD_REQUEST);
    }

    const booking = await bookingRepository.get(byPnr ? { pnr: id } : id);

    // Authorization check
    if (role !== Enums.USER_ROLES.ADMIN && booking.userId !== userId) {
        throw new AppError('You are not authorized to view this booking', StatusCodes.FORBIDDEN);
    }

    return booking;
}

async function getAllBookings(userId, role, query = {}) {
    for (const key of ['page', 'limit', 'userId']) {
        const value = query[key];
        if (value !== undefined && (typeof value !== 'string' || !/^[1-9]\d{0,8}$/.test(value) ||
            (key === 'limit' && Number(value) > 100))) throw new AppError('Invalid booking query', 400);
    }
    if (query.status !== undefined && !Object.values(Enums.BOOKING_STATUS).includes(query.status)) {
        throw new AppError('Invalid booking status', 400);
    }
    const filter = {};
    if (role !== Enums.USER_ROLES.ADMIN) {
        filter.userId = userId;
    } else if (query.userId) {
        filter.userId = Number(query.userId);
    }

    if (query.status && Object.values(Enums.BOOKING_STATUS).includes(query.status)) {
        filter.status = query.status;
    }

    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 10));
    const offset = (page - 1) * limit;

    const result = await bookingRepository.getAllBookings(filter, { offset, limit });

    return {
        totalItems: result.count,
        totalPages: Math.ceil(result.count / limit),
        currentPage: page,
        pageSize: limit,
        bookings: result.rows
    };
}

module.exports = {
    createBooking,
    confirmBooking,
    cancelBooking,
    expireStaleReservations,
    getBooking,
    getAllBookings
};
