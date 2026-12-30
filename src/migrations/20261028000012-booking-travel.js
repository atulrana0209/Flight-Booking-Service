module.exports = {
    async up(q, T) {
        // Backfill a disjoint namespace for existing integer IDs while writers are stopped.
        await q.addColumn('Bookings', 'pnr', { type: T.STRING(12) });
        await q.sequelize.query("UPDATE Bookings SET pnr = CONCAT('L', LPAD(id, 11, '0')) WHERE pnr IS NULL");
        await q.changeColumn('Bookings', 'pnr', { type: T.STRING(12), allowNull: false });
        await q.addIndex('Bookings', ['pnr'], { name: 'uq_booking_pnr', unique: true });
        await q.addColumn('Bookings', 'passengers', { type: T.JSON, allowNull: true });
    },
    async down(q) {
        const [rows] = await q.sequelize.query('SELECT 1 FROM Bookings LIMIT 1');
        if (rows.length) throw new Error('Preserve issued references and passengers before rollback');
        await q.removeColumn('Bookings', 'passengers');
        await q.removeColumn('Bookings', 'pnr');
    }
};
