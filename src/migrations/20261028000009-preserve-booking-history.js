'use strict';

// Replace both keys in a single ALTER so there is no unprotected write window.
async function changeDeleteRule(queryInterface, rule) {
  const keys = await queryInterface.getForeignKeyReferencesForTable('Bookings');
  const clauses = ['flightId', 'userId'].map(column => {
    const key = keys.find(item => item.columnName === column);
    if (!key) throw new Error(`Missing Bookings foreign key for ${column}`);
    const table = column === 'flightId' ? 'Flights' : 'Users';
    return `DROP FOREIGN KEY ${queryInterface.quoteIdentifier(key.constraintName)},
      ADD CONSTRAINT fk_booking_${column}_${rule} FOREIGN KEY (${column}) REFERENCES ${table}(id) ON DELETE ${rule}`;
  });
  await queryInterface.sequelize.query(`ALTER TABLE Bookings ${clauses.join(', ')}`);
}

module.exports = {
  up: qi => changeDeleteRule(qi, 'RESTRICT'),
  down: qi => changeDeleteRule(qi, 'CASCADE')
};
