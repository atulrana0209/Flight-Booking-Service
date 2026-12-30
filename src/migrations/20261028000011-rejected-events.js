module.exports = {
    async up(q, T) {
        await q.createTable('RejectedEvents', {
            position: { type: T.STRING(120), primaryKey: true },
            reason: { type: T.STRING(60), allowNull: false },
            digest: { type: T.STRING(64), allowNull: false },
            createdAt: T.DATE, updatedAt: T.DATE
        });
    },
    async down(q) {
        const [rows] = await q.sequelize.query('SELECT 1 FROM RejectedEvents LIMIT 1');
        if (rows.length) throw new Error('Preserve rejected events before rollback');
        await q.dropTable('RejectedEvents');
    }
};
