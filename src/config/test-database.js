'use strict';

const identityQuery = 'SELECT DATABASE() AS dbName';
const protectedNames = [
  'flights_dev', 'flights_prod', 'development', 'production',
  'mysql', 'information_schema', 'performance_schema', 'sys'
];

function testDatabaseConfig(env = process.env) {
  // The CLI selects --env test even when NODE_ENV is unset.
  if (env.NODE_ENV !== undefined && env.NODE_ENV !== 'test') {
    throw new Error('Test database requires NODE_ENV=test');
  }
  if (env.DB_NAME !== undefined) {
    throw new Error('Unset DB_NAME for tests. Only DB_TEST_NAME may select the test database');
  }
  for (const key of ['DB_TEST_NAME', 'DB_TEST_HOST', 'DB_TEST_PORT', 'DB_TEST_USER', 'DB_TEST_PASSWORD']) {
    if (!env[key]?.trim()) throw new Error(`Missing required test setting ${key}`);
  }

  const database = env.DB_TEST_NAME;
  if (!/^[a-zA-Z0-9_]{1,64}$/.test(database) || protectedNames.includes(database.toLowerCase())) {
    throw new Error('Unsafe DB_TEST_NAME. Use a separate disposable database');
  }
  const username = env.DB_TEST_USER;
  if (username !== username.trim() || ['root', 'flight_admin', env.DB_USER?.toLowerCase()].includes(username.toLowerCase())) {
    throw new Error('DB_TEST_USER must be a dedicated non-root test account');
  }
  if (env.DB_TEST_HOST !== env.DB_TEST_HOST.trim()) {
    throw new Error('Invalid DB_TEST_HOST');
  }
  const port = Number(env.DB_TEST_PORT);
  if (!/^[1-9]\d{0,4}$/.test(env.DB_TEST_PORT) || port > 65535) {
    throw new Error('Invalid DB_TEST_PORT');
  }

  return { database, username, password: env.DB_TEST_PASSWORD, host: env.DB_TEST_HOST, port };
}

function checkIdentity(rows, expected) {
  if (rows?.length !== 1 || rows[0]?.dbName !== expected) {
    throw new Error('Unsafe test connection. Active database does not match DB_TEST_NAME');
  }
}

// Sequelize CLI and the ORM both run this on every new mysql2 connection.
async function verifyTestConnection(connection) {
  try {
    const [rows] = await connection.promise().query(identityQuery);
    checkIdentity(rows, testDatabaseConfig().database);
  } catch (error) {
    connection.destroy();
    throw error;
  }
}

function assertTestTarget(sequelize) {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Test helpers require NODE_ENV=test');
  }
  const target = testDatabaseConfig();
  if (Object.keys(target).some(key => sequelize.config[key] !== target[key])) {
    throw new Error('Test configuration differs from the initialized Sequelize connection');
  }
  return target.database;
}

async function verifyTestDatabase(sequelize, transaction) {
  const expected = assertTestTarget(sequelize);
  const [rows] = await sequelize.query(identityQuery, { transaction });
  checkIdentity(rows, expected);
}

module.exports = { testDatabaseConfig, verifyTestConnection, assertTestTarget, verifyTestDatabase };
