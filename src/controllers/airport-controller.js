const { StatusCodes } = require('http-status-codes');

const { AirportService } = require('../services');
const { SuccessResponse } = require('../utils/common');

async function createAirport(req, res, next) {
    try {
        const airport = await AirportService.createAirport({
            name: req.body.name,
            code: req.body.code,
            address: req.body.address,
            cityId: req.body.cityId
        });
        return res.status(StatusCodes.CREATED).json(SuccessResponse.format(airport));
    } catch (error) {
        return next(error);
    }
}

async function getAirports(req, res, next) {
    try {
        const airports = await AirportService.getAirports();
        return res.status(StatusCodes.OK).json(SuccessResponse.format(airports));
    } catch (error) {
        return next(error);
    }
}

async function getAirport(req, res, next) {
    try {
        const airport = await AirportService.getAirport(req.params.id);
        return res.status(StatusCodes.OK).json(SuccessResponse.format(airport));
    } catch (error) {
        return next(error);
    }
}

async function destroyAirport(req, res, next) {
    try {
        const response = await AirportService.destroyAirport(req.params.id);
        return res.status(StatusCodes.OK).json(SuccessResponse.format(response));
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    createAirport,
    getAirports,
    getAirport,
    destroyAirport
}
