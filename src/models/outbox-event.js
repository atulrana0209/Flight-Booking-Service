module.exports = (sequelize, T) => sequelize.define('OutboxEvent', {
    id: { type: T.UUID, primaryKey: true, defaultValue: T.UUIDV4 },
    bookingId: T.INTEGER,
    type: T.STRING(40),
    payload: T.JSON,
    attempts: { type: T.INTEGER, defaultValue: 0 },
    availableAt: { type: T.DATE(3), defaultValue: T.NOW },
    publishedAt: T.DATE(3),
    lastError: T.STRING(100)
});
