module.exports = (sequelize, T) => sequelize.define('RejectedEvent', {
    position: { type: T.STRING(120), primaryKey: true },
    reason: T.STRING(60),
    digest: T.STRING(64)
});
