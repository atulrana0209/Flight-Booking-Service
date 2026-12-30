const { StatusCodes } = require('http-status-codes');

const { CityService } = require('../services');
const { SuccessResponse } = require('../utils/common');

async function createCity(req, res, next) {
    try {
        const city = await CityService.createCity({
            name: req.body.name
        });
        return res.status(StatusCodes.CREATED).json(SuccessResponse.format(city));
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    createCity
}
