const { StatusCodes } = require('http-status-codes');

const { AirplaneService } = require('../services');
const { SuccessResponse } = require('../utils/common');

async function createAirplane(req, res, next) {
    try {
        const airplane = await AirplaneService.createAirplane({
            modelNumber: req.body.modelNumber,
            capacity: req.body.capacity
        });
        return res.status(StatusCodes.CREATED).json(SuccessResponse.format(airplane));
    } catch (error) {
        return next(error);
    }
}

async function getAirplanes(req, res, next) {
    try {
        const airplanes = await AirplaneService.getAirplanes();
        return res.status(StatusCodes.OK).json(SuccessResponse.format(airplanes));
    } catch (error) {
        return next(error);
    }
}

async function getAirplane(req, res, next) {
    try {
        const airplane = await AirplaneService.getAirplane(req.params.id);
        return res.status(StatusCodes.OK).json(SuccessResponse.format(airplane));
    } catch (error) {
        return next(error);
    }
}

async function destroyAirplane(req, res, next) {
    try {
        const result = await AirplaneService.destroyAirplane(req.params.id);
        return res.status(StatusCodes.OK).json(SuccessResponse.format(result));
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    createAirplane,
    getAirplanes,
    getAirplane,
    destroyAirplane
}
