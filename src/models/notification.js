module.exports = (sequelize, T) => sequelize.define('Notification', {
    eventId: { type: T.UUID, primaryKey: true },
    bookingId: T.INTEGER,
    type: T.STRING(40)
});
