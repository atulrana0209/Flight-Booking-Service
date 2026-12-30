const express = require('express');

const { BookingController } = require('../../controllers');
const { AuthMiddlewares, BookingMiddlewares, IdempotencyMiddlewares } = require('../../middlewares');
const { Enums } = require('../../utils/common');

const router = express.Router();
router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});
router.get('/pnr/:pnr', AuthMiddlewares.authenticate, BookingController.getBooking);
router.get('/:id/ticket', AuthMiddlewares.authenticate, BookingController.ticket);

router.post(
    '/',
    AuthMiddlewares.authenticate,
    IdempotencyMiddlewares.handleIdempotency,
    BookingMiddlewares.validateCreateBookingRequest,
    BookingController.createBooking
);

router.get(
    '/',
    AuthMiddlewares.authenticate,
    BookingController.getAllBookings
);

router.post(
    '/sweep-expired',
    AuthMiddlewares.authenticate,
    AuthMiddlewares.authorize(Enums.USER_ROLES.ADMIN),
    BookingController.expireStaleReservations
);

router.get(
    '/:id',
    AuthMiddlewares.authenticate,
    BookingController.getBooking
);

router.post(
    '/:id/confirm',
    AuthMiddlewares.authenticate,
    BookingController.confirmBooking
);

router.post(
    '/:id/cancel',
    AuthMiddlewares.authenticate,
    BookingController.cancelBooking
);

module.exports = router;
