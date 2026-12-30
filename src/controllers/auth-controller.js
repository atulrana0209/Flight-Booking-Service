const { StatusCodes } = require('http-status-codes');
const { UserService } = require('../services');
const { Enums } = require('../utils/common');
const AppError = require('../utils/errors/app-error');

async function signup(req, res, next) {
    try {
        const { name, email, password, role } = req.body;
        if (role !== undefined && role !== Enums.USER_ROLES.CUSTOMER) {
            throw new AppError('Public signup only supports the customer role', StatusCodes.BAD_REQUEST);
        }

        const response = await UserService.signup({ name, email, password });

        return res.status(StatusCodes.CREATED).json({
            success: true,
            message: 'Successfully registered user',
            data: response,
            error: {}
        });
    } catch (error) {
        return next(error);
    }
}

async function signin(req, res, next) {
    try {
        const response = await UserService.signin({
            email: req.body.email,
            password: req.body.password
        });

        return res.status(StatusCodes.OK).json({
            success: true,
            message: 'Successfully authenticated user',
            data: response,
            error: {}
        });
    } catch (error) {
        return next(error);
    }
}

async function me(req, res, next) {
    return res.status(StatusCodes.OK).json({
        success: true,
        message: 'Successfully fetched current user',
        data: req.user,
        error: {}
    });
}

module.exports = {
    signup,
    signin,
    me
};
