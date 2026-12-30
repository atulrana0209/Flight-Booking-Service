const { StatusCodes } = require('http-status-codes');
const { FlightService } = require('../services');

async function createFlight(req, res, next) {
    try {
        const flight = await FlightService.createFlight({
            flightNumber: req.body.flightNumber,
            airplaneId: req.body.airplaneId,
            departureAirportId: req.body.departureAirportId,
            arrivalAirportId: req.body.arrivalAirportId,
            arrivalTime: req.body.arrivalTime,
            departureTime: req.body.departureTime,
            price: req.body.price,
            boardingGate: req.body.boardingGate,
            totalSeats: req.body.totalSeats
        });

        return res.status(StatusCodes.CREATED).json({
            success: true,
            message: 'Successfully created a flight',
            data: flight,
            error: {}
        });
    } catch (error) {
        return next(error);
    }
}

async function getAllFlights(req, res, next) {
    try {
        const flights = await FlightService.getAllFlights(req.query);
        return res.status(StatusCodes.OK).json({
            success: true,
            message: 'Successfully fetched all flights',
            data: flights,
            error: {}
        });
    } catch (error) {
        return next(error);
    }
}

async function getFlight(req, res, next) {
    try {
        const flight = await FlightService.getFlight(req.params.id);
        return res.status(StatusCodes.OK).json({
            success: true,
            message: 'Successfully fetched flight details',
            data: flight,
            error: {}
        });
    } catch (error) {
        return next(error);
    }
}

async function updateSeats(req, res, next) {
    try {
        const response = await FlightService.updateSeats({
            flightId: req.params.id,
            seats: req.body.seats, 
            dec: req.body.dec
        });

        return res.status(StatusCodes.OK).json({
            success: true,
            message: 'Successfully updated seats of the flight',
            data: response,
            error: {}
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    createFlight,
    getAllFlights,
    getFlight,
    updateSeats
};
