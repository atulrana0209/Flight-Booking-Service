const express = require('express');

const { AuthController } = require('../../controllers');
const { AuthMiddlewares } = require('../../middlewares');

const router = express.Router();

router.post(
    '/signup',
    AuthMiddlewares.authLimiter,
    AuthMiddlewares.validateAuthRequest,
    AuthController.signup
);

router.post(
    '/signin',
    AuthMiddlewares.authLimiter,
    AuthMiddlewares.validateAuthRequest,
    AuthController.signin
);

router.get(
    '/me',
    AuthMiddlewares.authenticate,
    AuthController.me
);

module.exports = router;
