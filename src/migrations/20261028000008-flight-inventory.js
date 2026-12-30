'use strict';

// Run with writers stopped. Historical availability alone excludes held seats.
const allocations = `
  SELECT flightId, SUM(noOfSeats) AS allocated FROM Bookings
  WHERE status IN ('PENDING','CONFIRMED') GROUP BY flightId
`;

module.exports = {
  async up({ sequelize }) {
    const [invalid] = await sequelize.query(`
      SELECT 1 FROM Flights f
      LEFT JOIN Airplanes a ON a.id = f.airplaneId
      LEFT JOIN (${allocations}) b ON b.flightId = f.id
      WHERE a.capacity IS NULL OR f.totalSeats < 0
        OR f.totalSeats + COALESCE(b.allocated, 0) > a.capacity
      UNION ALL
      SELECT 1 FROM Bookings WHERE noOfSeats <= 0 OR status = ''
      LIMIT 1
    `);
    if (invalid.length) throw new Error('Invalid historical inventory or booking. Stop for authorized reconciliation.');

    await sequelize.query('ALTER TABLE Flights ADD COLUMN seatCapacity INT NULL');
    await sequelize.query(`
      UPDATE Flights f LEFT JOIN (${allocations}) b ON b.flightId = f.id
      SET f.seatCapacity = f.totalSeats + COALESCE(b.allocated, 0)
    `);
    await sequelize.query(`
      ALTER TABLE Flights MODIFY seatCapacity INT NOT NULL,
      ADD CONSTRAINT chk_flight_inventory CHECK (totalSeats BETWEEN 0 AND seatCapacity)
    `);
    await sequelize.query('ALTER TABLE Bookings ADD CONSTRAINT chk_booking_quantity CHECK (noOfSeats > 0)');
  },

  async down({ sequelize }) {
    await sequelize.query('ALTER TABLE Bookings DROP CHECK chk_booking_quantity');
    await sequelize.query('ALTER TABLE Flights DROP CHECK chk_flight_inventory, DROP COLUMN seatCapacity');
  }
};
