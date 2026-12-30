module.exports = (sequelize, T) => sequelize.define('Payment', {
    reference: { type: T.UUID, primaryKey: true, defaultValue: T.UUIDV4 },
    bookingId: { type: T.INTEGER, unique: true, allowNull: false },
    amountMinor: { type: T.BIGINT.UNSIGNED, allowNull: false },
    currency: { type: T.CHAR(3), allowNull: false },
    status: { type: T.ENUM('PENDING', 'PAID', 'FAILED', 'VOIDED', 'REFUNDED'), defaultValue: 'PENDING' },
    refundReference: { type: T.UUID, unique: true }
});
