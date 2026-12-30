'use strict';

module.exports = {
  async up(q, S) {
    const id = { type: S.UUID, primaryKey: true, allowNull: false };
    const timestamps = {
      createdAt: { type: S.DATE(3), allowNull: false },
      updatedAt: { type: S.DATE(3), allowNull: false }
    };
    await q.addColumn('Bookings', 'paymentRequired', { type: S.BOOLEAN, allowNull: false, defaultValue: false });
    await q.createTable('Payments', {
      reference: id,
      bookingId: { type: S.INTEGER, unique: true, allowNull: false,
        references: { model: 'Bookings', key: 'id' }, onDelete: 'RESTRICT' },
      amountMinor: { type: S.BIGINT.UNSIGNED, allowNull: false },
      currency: { type: S.CHAR(3), allowNull: false },
      status: { type: S.ENUM('PENDING', 'PAID', 'FAILED', 'VOIDED', 'REFUNDED'), allowNull: false },
      refundReference: { type: S.UUID, unique: true },
      ...timestamps
    });
    await q.createTable('OutboxEvents', {
      id, bookingId: { type: S.INTEGER, allowNull: false },
      type: { type: S.STRING(40), allowNull: false },
      payload: { type: S.JSON, allowNull: false },
      attempts: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
      availableAt: { type: S.DATE(3), allowNull: false },
      publishedAt: S.DATE(3), lastError: S.STRING(100), ...timestamps
    });
    await q.addIndex('OutboxEvents', ['publishedAt', 'availableAt']);
    await q.createTable('Notifications', {
      eventId: id, bookingId: { type: S.INTEGER, allowNull: false },
      type: { type: S.STRING(40), allowNull: false }, ...timestamps
    });
  },

  async down(q) {
    const [rows] = await q.sequelize.query(`SELECT 1 FROM Bookings WHERE paymentRequired = 1
      UNION ALL SELECT 1 FROM OutboxEvents UNION ALL SELECT 1 FROM Notifications LIMIT 1`);
    if (rows.length) throw new Error('Preserve payment and event history before rollback');
    await q.dropTable('Notifications');
    await q.dropTable('OutboxEvents');
    await q.dropTable('Payments');
    await q.removeColumn('Bookings', 'paymentRequired');
  }
};
