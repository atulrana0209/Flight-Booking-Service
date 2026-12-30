const { search, invalidate } = require('./search-cache');
const { StatusCodes } = require('http-status-codes');
const { Op } = require('sequelize');
const { FlightRepository } = require('../repositories');
const AppError = require('../utils/errors/app-error');

const { Flight, Airplane } = require('../models');
const { executeWithRetry } = require('../utils/helpers/transaction-helper');

const flightRepository = new FlightRepository();

async function createFlight(data) {
    try {
        if (data.departureAirportId === data.arrivalAirportId) {
            throw new AppError('Departure and arrival airports cannot be the same', StatusCodes.BAD_REQUEST);
        }
        return await executeWithRetry(async transaction => {
            const airplane = await Airplane.findByPk(data.airplaneId, { transaction, lock: transaction.LOCK.SHARE });
            if (!airplane || !Number.isSafeInteger(data.totalSeats) ||
                data.totalSeats <= 0 || data.totalSeats > airplane.capacity) {
                throw new AppError('Invalid seat capacity for this aircraft', StatusCodes.BAD_REQUEST);
            }
            transaction.afterCommit(invalidate);
            return Flight.create(data, { transaction });
        });
    } catch(error) {
        if(error instanceof AppError) throw error;
        if(error.name == 'SequelizeValidationError') {
            let explanation = [];
            error.errors.forEach((err) => {
                explanation.push(err.message);
            });
            throw new AppError(explanation, StatusCodes.BAD_REQUEST);
        }
        throw new AppError('Cannot create a new Flight object', StatusCodes.INTERNAL_SERVER_ERROR);
    }
}

async function getAllFlights(query) {
    const { trips, price, travellers, tripDate, sort, page = '1', limit = '10' } = query;
    const invalid = () => { throw new AppError('Invalid flight search parameters', 400); };
    if (Object.values(query).some(value => typeof value !== 'string' || value.length > 100) ||
        !/^[1-9]\d{0,5}$/.test(page) || !/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 100) invalid();

    const filter = {};
    const order = [];
    if (trips !== undefined) {
        if (!/^[a-z0-9]{2,8}-[a-z0-9]{2,8}$/i.test(trips)) invalid();
        const [from, to] = trips.toUpperCase().split('-');
        if (from === to) invalid();
        filter.departureAirportId = from;
        filter.arrivalAirportId = to;
    }
    if (price !== undefined) {
        if (!/^\d{1,9}(-\d{1,9})?$/.test(price)) invalid();
        const [min, max = 20000] = price.split('-').map(Number);
        if (min > max) invalid();
        filter.price = { [Op.between]: [min, max] };
    }
    if (travellers !== undefined) {
        if (!/^[1-9]\d{0,3}$/.test(travellers)) invalid();
        filter.totalSeats = { [Op.gte]: Number(travellers) };
    }
    if (tripDate !== undefined) {
        const start = Date.parse(tripDate);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(tripDate) || !Number.isFinite(start) ||
            new Date(start).toISOString().slice(0, 10) !== tripDate) invalid();
        filter.departureTime = { [Op.gte]: new Date(start), [Op.lt]: new Date(start + 86400000) };
    }
    if (sort !== undefined) {
        for (const term of sort.split(',')) {
            if (!/^(price|arrivalTime|departureTime|totalSeats|flightNumber|id)_(ASC|DESC|asc|desc)$/.test(term)) invalid();
            const [field, direction] = term.split('_');
            order.push([field, direction.toUpperCase()]);
        }
    }
    order.push(['id', 'ASC']);
    const pagination = { offset: (Number(page) - 1) * Number(limit), limit: Number(limit) };
    // Sequelize operators use Symbol keys, so fingerprint the validated inputs explicitly.
    const params = [trips?.toUpperCase(), price?.split('-').map(Number), travellers, tripDate, order, pagination];
    return search(params, async () => {
        const results = await flightRepository.getAllFlights(filter, order, pagination);
        return {
            totalItems: results.count,
            totalPages: Math.ceil(results.count / pagination.limit),
            currentPage: Number(page),
            pageSize: pagination.limit,
            flights: results.rows
        };
    });
}

async function getFlight(id) {
    try {
        const flight = await flightRepository.get(id);
        return flight;
    } catch(error) {
        if(error.statusCode == StatusCodes.NOT_FOUND) {
            throw new AppError('The flight you requested is not present', error.statusCode);
        }
        if (error instanceof AppError) throw error;
        throw new AppError('Cannot fetch data of the flight', StatusCodes.INTERNAL_SERVER_ERROR);
    }
}

async function updateSeats(data) {
    try {
        const response = await flightRepository.updateRemainingSeats(data.flightId, data.seats, data.dec);
        return response;
    } catch(error) {
        if (error instanceof AppError) throw error;
        throw new AppError('Cannot update data of the flight', StatusCodes.INTERNAL_SERVER_ERROR);
    }
}
 
module.exports = {
    createFlight,
    getAllFlights,
    getFlight,
    updateSeats
};
