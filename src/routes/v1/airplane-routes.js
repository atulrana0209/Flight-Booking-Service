const express = require('express');

const { AirplaneController } = require('../../controllers');
const { AirplaneMiddlewares, AuthMiddlewares } = require('../../middlewares');
const { Enums } = require('../../utils/common');

const router = express.Router();

router.post('/',
        AuthMiddlewares.authenticate,
        AuthMiddlewares.authorize(Enums.USER_ROLES.ADMIN),
        AirplaneMiddlewares.validateCreateRequest,
        AirplaneController.createAirplane);

router.get('/',
        AirplaneController.getAirplanes);

router.get('/:id',
        AirplaneController.getAirplane);

router.delete('/:id',
        AuthMiddlewares.authenticate,
        AuthMiddlewares.authorize(Enums.USER_ROLES.ADMIN),
        AirplaneController.destroyAirplane);

module.exports = router;
