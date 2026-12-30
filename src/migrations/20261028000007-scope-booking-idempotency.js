'use strict';

// MySQL commits DDL per table. Allow a retry after an interrupted ALTER.
async function hasIndex(queryInterface, table, name) {
  const indexes = await queryInterface.showIndex(table);
  return indexes.some(index => index.name === name && index.unique);
}

module.exports = {
  async up(queryInterface) {
    const db = queryInterface.sequelize;
    const [duplicates] = await db.query(`
      SELECT 1 FROM Bookings WHERE idempotencyKey IS NOT NULL
      GROUP BY userId, idempotencyKey HAVING COUNT(*) > 1 LIMIT 1
    `);
    if (duplicates.length) {
      throw new Error('Duplicate booking keys for a user. Stop for separately authorized reconciliation.');
    }

    if (!await hasIndex(queryInterface, 'Bookings', 'uq_bookings_user_key')) {
      await queryInterface.addIndex('Bookings', ['userId', 'idempotencyKey'], {
        name: 'uq_bookings_user_key', unique: true
      });
    }
    if (!await hasIndex(queryInterface, 'IdempotencyKeys', 'uq_idempotency_user_key')) {
      await db.query(`
        ALTER TABLE IdempotencyKeys DROP INDEX \`key\`,
        ADD UNIQUE INDEX uq_idempotency_user_key (userId, \`key\`)
      `);
    }
  },

  async down(queryInterface) {
    const db = queryInterface.sequelize;
    const [shared] = await db.query(`
      SELECT 1 FROM IdempotencyKeys GROUP BY \`key\` HAVING COUNT(*) > 1 LIMIT 1
    `);
    if (shared.length) {
      throw new Error('Cannot restore global key uniqueness while multiple users share keys.');
    }
    if (await hasIndex(queryInterface, 'IdempotencyKeys', 'uq_idempotency_user_key')) {
      // InnoDB may have retired the implicit userId FK index during up.
      const indexes = await queryInterface.showIndex('IdempotencyKeys');
      if (!indexes.some(index => index.name === 'userId')) {
        await queryInterface.addIndex('IdempotencyKeys', ['userId'], { name: 'userId' });
      }
      await db.query(`
        ALTER TABLE IdempotencyKeys DROP INDEX uq_idempotency_user_key,
        ADD UNIQUE INDEX \`key\` (\`key\`)
      `);
    }
    if (await hasIndex(queryInterface, 'Bookings', 'uq_bookings_user_key')) {
      await queryInterface.removeIndex('Bookings', 'uq_bookings_user_key');
    }
  }
};
