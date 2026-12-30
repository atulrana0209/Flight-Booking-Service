const { ServerConfig, Logger } = require('../config');
const bookings = require('./booking-service');

function startExpiryScheduler(interval = ServerConfig.SWEEP_INTERVAL_MS) {
    let active;
    const timer = setInterval(() => {
        if (active) return;
        active = bookings.expireStaleReservations()
            .catch(() => Logger.error('Reservation sweep failed'))
            .finally(() => { active = null; });
    }, interval);
    timer.unref();
    return async function stop() {
        clearInterval(timer);
        await active;
    };
}

module.exports = { startExpiryScheduler };
