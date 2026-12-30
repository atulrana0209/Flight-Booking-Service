const dotenv = require('dotenv');
dotenv.config();
const { testDatabaseConfig, verifyTestConnection } = require('./test-database');

const baseConfig = {
  dialectOptions: process.env.NODE_ENV !== 'test' && process.env.DB_SERVER_KEY_FILE
    ? { serverPublicKey: require('node:fs').readFileSync(process.env.DB_SERVER_KEY_FILE, 'utf8') }
    : {},
  username: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  host: process.env.DB_HOST || '127.0.0.1',
  port: process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306,
  dialect: 'mysql',
  logging: false,
  pool: {
    max: process.env.DB_POOL_MAX ? Number(process.env.DB_POOL_MAX) : 25,
    min: process.env.DB_POOL_MIN ? Number(process.env.DB_POOL_MIN) : 2,
    acquire: 30000,
    idle: 10000
  },
  seederStorage: 'sequelize',
  retry: {
    max: 3,
    match: [
      /SequelizeDeadlockError/,
      /ER_LOCK_DEADLOCK/,
      /Deadlock found when trying to get lock/,
      /Lock wait timeout exceeded/,
      /Connection lost/,
      /ECONNRESET/
    ]
  }
};

module.exports = {
  development: {
    ...baseConfig,
    database: process.env.DB_NAME || 'flights_dev',
  },
  // Resolve lazily so development and production need no test credentials.
  get test() {
    return {
      ...baseConfig,
      ...testDatabaseConfig(),
      dialectOptions: process.env.DB_TEST_SERVER_KEY ? { serverPublicKey: process.env.DB_TEST_SERVER_KEY } : {},
      hooks: { afterConnect: verifyTestConnection }
    };
  },
  production: {
    ...baseConfig,
    database: process.env.DB_NAME || 'flights_prod',
  },
};
