if (process.env.NODE_ENV !== 'test') {
  throw new Error('Refusing to run Jest outside NODE_ENV=test');
}

const { verifyTestDatabase } = require('../src/config/test-database');

const db = require('../src/models');

beforeAll(async () => {
  await verifyTestDatabase(db.sequelize);
});

afterAll(async () => {
  await db.sequelize.close();
});
