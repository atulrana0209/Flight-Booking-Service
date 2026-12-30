const express = require('express');

const { AirportController } = require('../../controllers');
const { AirportMiddlewares, AuthMiddlewares } = require('../../middlewares');
const { Enums } = require('../../utils/common');

const router = express.Router();

router.post('/',
        AuthMiddlewares.authenticate,
        AuthMiddlewares.authorize(Enums.USER_ROLES.ADMIN),
        AirportMiddlewares.validateCreateRequest,
        AirportController.createAirport);

router.get('/',
    AirportController.getAirports);

router.get('/:id',
    AirportController.getAirport);

router.delete('/:id',
    AuthMiddlewares.authenticate,
    AuthMiddlewares.authorize(Enums.USER_ROLES.ADMIN),
    AirportController.destroyAirport);

module.exports = router;
