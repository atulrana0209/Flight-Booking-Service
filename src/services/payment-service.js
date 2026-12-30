const { Payment } = require('../models');
const { withBooking, transition, refund, recordEvent } = require('./booking-lifecycle');
const AppError = require('../utils/errors/app-error');

function ownerOperation(bookingId, userId, operation) {
    return withBooking(Number(bookingId), async context => {
        const { booking, payment } = context;
        if (booking.userId !== userId) throw new AppError('Booking owner required', 403);
        if (!booking.paymentRequired) throw new AppError('Legacy booking has no payment flow', 409);
        if (!payment && operation !== 'initiate') throw new AppError('Payment not found', 404);
        if (operation === 'read') return payment;

        if (operation === 'refund') {
            if (payment.status === 'REFUNDED') return payment;
            if (payment.status !== 'PAID' || booking.status !== 'CONFIRMED') {
                throw new AppError('Payment is not refundable', 409);
            }
            await transition(context, 'CANCELLED');
            return payment;
        }

        if (payment) return payment; // One payment intent per reservation, including terminal outcomes.
        if (booking.status !== 'PENDING' || !booking.expiresAt || context.due) {
            throw new AppError('Reservation is not payable', 409);
        }
        // Flight and booking prices are stored in whole rupees. The provider uses paise.
        const amountMinor = booking.totalCost * 100;
        if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new AppError('Invalid booking price', 409);
        return Payment.create({ bookingId: booking.id, amountMinor, currency: 'INR' },
            { transaction: context.transaction });
    });
}

async function settle({ reference, amountMinor, currency, outcome }) {
    if (typeof reference !== 'string' || !/^[0-9a-f-]{36}$/.test(reference) ||
        !Number.isSafeInteger(amountMinor) || amountMinor <= 0 || currency !== 'INR' ||
        !['SUCCESS', 'FAILURE'].includes(outcome)) throw new AppError('Invalid provider result', 400);

    const intent = await Payment.findByPk(reference);
    if (!intent) throw new AppError('Unknown payment reference', 404);
    return withBooking(intent.bookingId, async context => {
        const { payment, booking, transaction, due } = context;
        if (!booking.paymentRequired || payment?.reference !== reference || payment.currency !== currency ||
            Number(payment.amountMinor) !== amountMinor || booking.totalCost * 100 !== amountMinor) {
            throw new AppError('Payment does not match reservation', 409);
        }
        if (['REFUNDED', 'PAID'].includes(payment.status)) return payment;
        const payable = payment.status === 'PENDING' && booking.status === 'PENDING' && booking.expiresAt && !due;
        if (outcome === 'FAILURE') {
            if (payment.status !== 'PENDING') return payment;
            await payment.update({ status: 'FAILED' }, { transaction });
            if (booking.status === 'PENDING') await transition(context, due ? 'EXPIRED' : 'FAILED');
            return payment;
        }

        await payment.update({ status: 'PAID' }, { transaction });
        await recordEvent(transaction, booking.id, 'payment.succeeded', { reference });
        if (payable) await transition(context, 'CONFIRMED');
        else if (booking.status === 'PENDING') await transition(context, 'EXPIRED');
        else await refund(payment, transaction);
        return payment;
    });
}

module.exports = { ownerOperation, settle };
