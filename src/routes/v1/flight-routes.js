const express = require('express');

const { FlightController } = require('../../controllers');
const { FlightMiddlewares, AuthMiddlewares } = require('../../middlewares');
const { Enums } = require('../../utils/common');

const router = express.Router();

router.post(
    '/',
    AuthMiddlewares.authenticate,
    AuthMiddlewares.authorize(Enums.USER_ROLES.ADMIN),
    FlightMiddlewares.validateCreateRequest,
    FlightController.createFlight
);

router.get('/', FlightController.getAllFlights);

router.get('/:id', FlightController.getFlight);

router.patch(
    '/:id/seats',
    AuthMiddlewares.authenticate,
    AuthMiddlewares.authorize(Enums.USER_ROLES.ADMIN),
    FlightMiddlewares.validateUpdateSeatsRequest,
    FlightController.updateSeats
);

module.exports = router;
