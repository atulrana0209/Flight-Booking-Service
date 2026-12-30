const { ServerConfig, Logger } = require('./config');
ServerConfig.validateRuntime();
const app = require('./app');
const db = require('./models');
const { client } = require('./config/redis');
const { startExpiryScheduler } = require('./services/expiry-scheduler');

const server = app.listen(ServerConfig.PORT, () => Logger.info('HTTP server listening', { port: ServerConfig.PORT }));
const stopSweeps = startExpiryScheduler();
const { startEvents } = require('./services/booking-events');
const broker = process.env.NODE_ENV === 'test' ? process.env.KAFKA_TEST_BROKER : process.env.KAFKA_BROKER;
const events = startEvents(broker, process.env.KAFKA_GROUP_ID);
let closing = false;

async function shutdown() {
    if (closing) return;
    closing = true;
    const deadline = setTimeout(() => process.exit(1), 30000);
    try {
        await Promise.all([events.then(stop => stop()), stopSweeps(), new Promise(resolve => server.close(resolve))]);
        client?.disconnect();
        await db.sequelize.close();
        Logger.info('Shutdown complete');
        clearTimeout(deadline);
    } catch {
        Logger.error('Shutdown failed');
        process.exit(1);
    }
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
