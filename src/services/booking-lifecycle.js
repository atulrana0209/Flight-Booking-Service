const { randomUUID } = require('node:crypto');
const { Booking, Flight, Payment, OutboxEvent } = require('../models');
const { invalidate } = require('./search-cache');
const { executeWithRetry } = require('../utils/helpers/transaction-helper');
const AppError = require('../utils/errors/app-error');

function recordEvent(transaction, bookingId, type, payload = {}) {
    return OutboxEvent.create({ bookingId, type, payload }, { transaction });
}

// All transitions, including provider callbacks, lock flight -> booking -> payment.
async function withBooking(id, operation) {
    if (!Number.isSafeInteger(id) || id <= 0) throw new AppError('Invalid booking ID', 400);
    const snapshot = await Booking.findByPk(id);
    if (!snapshot) throw new AppError('Booking does not exist', 404);
    return executeWithRetry(async transaction => {
        const options = { transaction, lock: transaction.LOCK.UPDATE };
        const flight = await Flight.findByPk(snapshot.flightId, options);
        const booking = await Booking.findByPk(id, options);
        if (!flight || !booking || booking.flightId !== flight.id) throw new AppError('Booking unavailable', 404);
        const payment = booking.paymentRequired
            ? await Payment.findOne({ where: { bookingId: id }, ...options }) : null;
        const due = booking.status === 'PENDING' && booking.expiresAt && booking.expiresAt.getTime() <= Date.now();
        return operation({ booking, flight, payment, transaction, snapshot, due });
    });
}

// The local mock ledger models a full refund as one durable credit per payment.
async function refund(payment, transaction) {
    if (payment.status === 'REFUNDED') return;
    if (payment.status !== 'PAID') throw new AppError('Payment has not settled', 409);
    await payment.update({ status: 'REFUNDED', refundReference: randomUUID() }, { transaction });
    await recordEvent(transaction, payment.bookingId, 'payment.refunded', { reference: payment.reference });
}

async function transition({ booking, flight, payment, transaction }, status) {
    if (status === 'CONFIRMED') {
        if (booking.status !== 'PENDING' || (booking.paymentRequired && payment?.status !== 'PAID')) {
            throw new AppError('Payment required before confirmation', 409);
        }
        booking.expiresAt = null;
    } else {
        if (!['PENDING', 'CONFIRMED'].includes(booking.status) ||
            !['CANCELLED', 'FAILED', 'EXPIRED'].includes(status)) throw new AppError('Invalid release', 409);
        if (flight.totalSeats + booking.noOfSeats > flight.seatCapacity) {
            throw new AppError('Seat release exceeds flight capacity', 409);
        }
        transaction.afterCommit(invalidate);
        await flight.increment('totalSeats', { by: booking.noOfSeats, transaction });
        if (payment?.status === 'PAID') await refund(payment, transaction);
        if (payment?.status === 'PENDING') await payment.update({ status: 'VOIDED' }, { transaction });
    }
    booking.status = status;
    await booking.save({ transaction });
    await recordEvent(transaction, booking.id, 'booking.' + status.toLowerCase());
    return booking;
}

module.exports = { withBooking, transition, refund, recordEvent };
