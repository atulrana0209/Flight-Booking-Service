const { invalidate } = require('../services/search-cache');
const { Sequelize } = require('sequelize');
const { StatusCodes } = require('http-status-codes');

const CrudRepository = require('./crud-repository');
const { Flight, Airplane, Airport, City, Booking } = require('../models');
const { executeWithRetry } = require('../utils/helpers/transaction-helper');
const { BOOKING_STATUS } = require('../utils/common/enums');
const AppError = require('../utils/errors/app-error');

class FlightRepository extends CrudRepository {
    constructor() {
        super(Flight);
    }

    async getAllFlights(filter, sort, pagination = {}) {
        const queryOptions = {
            where: filter,
            order: sort,
            include: [
                {
                    model: Airplane,
                    required: true,
                    as: 'airplaneDetail',
                },
                {
                    model: Airport,
                    required: true,
                    as: 'departureAirport',
                    on: {
                        col1: Sequelize.where(Sequelize.col("Flight.departureAirportId"), "=", Sequelize.col("departureAirport.code"))
                    },
                    include: {
                        model: City,
                        required: true
                    }
                },
                {
                    model: Airport,
                    required: true,
                    as: 'arrivalAirport',
                    on: {
                        col1: Sequelize.where(Sequelize.col("Flight.arrivalAirportId"), "=", Sequelize.col("arrivalAirport.code"))
                    },
                    include: {
                        model: City,
                        required: true
                    }
                }
            ]
        };

        if (pagination.limit !== undefined) {
            queryOptions.limit = pagination.limit;
        }
        if (pagination.offset !== undefined) {
            queryOptions.offset = pagination.offset;
        }

        // Filters target the base table. Each joined relationship is to-one,
        // and required lookups are backed by non-null foreign keys.
        const [count, rows] = await Promise.all([
            Flight.count({ where: filter }),
            Flight.findAll(queryOptions)
        ]);
        return { count, rows };
    }

    async updateRemainingSeats(flightId, seats, dec = true) {
        if (!Number.isSafeInteger(seats) || seats <= 0 || ![true, false, 1, 0, '1', '0'].includes(dec)) {
            throw new AppError('Invalid seat adjustment', StatusCodes.BAD_REQUEST);
        }
        return executeWithRetry(async transaction => {
            const flight = await Flight.findByPk(flightId, { transaction, lock: transaction.LOCK.UPDATE });
            if (!flight) throw new AppError('Flight does not exist', StatusCodes.NOT_FOUND);

            const remaining = flight.totalSeats + (Number(dec) ? -seats : seats);
            if (remaining < 0) {
                throw new AppError('Insufficient seats available on this flight', StatusCodes.BAD_REQUEST);
            }
            if (remaining > flight.totalSeats) {
                // First consistent read after the flight lock. All allocation writers lock this flight first.
                const allocated = await Booking.sum('noOfSeats', {
                    where: { flightId: flight.id, status: [BOOKING_STATUS.PENDING, BOOKING_STATUS.CONFIRMED] },
                    transaction
                });
                if (remaining + Number(allocated) > flight.seatCapacity) {
                    throw new AppError('Adjustment exceeds unallocated capacity', StatusCodes.BAD_REQUEST);
                }
            }
            transaction.afterCommit(invalidate);
            return flight.update({ totalSeats: remaining }, { transaction });
        });
    }
}

module.exports = FlightRepository;
