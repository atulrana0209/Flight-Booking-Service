'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.addIndex('Bookings', ['userId', 'createdAt', 'id'], { name: 'idx_booking_history' });
  },
  async down(queryInterface) {
    await queryInterface.removeIndex('Bookings', 'idx_booking_history');
  }
};
