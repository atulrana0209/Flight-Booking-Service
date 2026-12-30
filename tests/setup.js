if (process.env.NODE_ENV !== 'test') {
  throw new Error('Refusing to run Jest outside NODE_ENV=test');
}

const { verifyTestDatabase } = require('../src/config/test-database');

const db = require('../src/models');
const { client } = require('../src/config/redis');

beforeAll(async () => {
  await verifyTestDatabase(db.sequelize);
});

afterAll(async () => {
  if (client && client.status !== 'end') {
    const ended = new Promise(resolve => client.once('end', resolve));
    client.disconnect();
    await ended;
  }
  await db.sequelize.close();
});
