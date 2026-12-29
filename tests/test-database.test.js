const { execFileSync } = require('node:child_process');
const path = require('node:path');
const db = require('../src/models');
const config = require('../src/config/config');
const { testDatabaseConfig, verifyTestConnection } = require('../src/config/test-database');
const { cleanDatabase } = require('./helpers/test-helpers');

describe('Test database isolation', () => {
  afterEach(() => jest.restoreAllMocks());

  it('uses the same explicit target for Sequelize CLI, models and the connected session', async () => {
    const cli = require('../.sequelizerc');
    expect(cli.env).toBe('test');
    const target = require(cli.config).test;
    expect(target.database).toBe(process.env.DB_TEST_NAME);
    expect(target.hooks.afterConnect).toBe(verifyTestConnection);
    expect(db.sequelize.getDatabaseName()).toBe(target.database);
    const [[row]] = await db.sequelize.query('SELECT DATABASE() AS dbName');
    expect(row.dbName).toBe(target.database);
  });

  it.each([['--env', 'development'], ['--url=unused']])(
    'refuses a CLI target override (%s) before loading a driver', (...args) => {
      jest.replaceProperty(process, 'argv', ['node', 'sequelize-cli', 'db:migrate', '--env', 'test', ...args]);
      jest.isolateModules(() => {
        expect(() => require('../.sequelizerc')).toThrow('cannot override');
      });
    }
  );

  it.each(['DB_TEST_NAME', 'DB_TEST_USER', 'DB_TEST_PASSWORD', 'DB_TEST_HOST', 'DB_TEST_PORT'])(
    'rejects missing %s instead of using development defaults', key => {
      expect(() => testDatabaseConfig({ ...process.env, [key]: ' ' })).toThrow(key);
    }
  );

  it.each(['another_schema', process.env.DB_TEST_NAME])('rejects a simultaneous DB_NAME (%s)', name => {
    jest.replaceProperty(process, 'env', { ...process.env, DB_NAME: name });
    expect(() => config.test).toThrow('Unset DB_NAME');
  });

  it.each(['flights_dev', 'FLIGHTS_PROD', 'mysql'])('rejects protected schema %s', name => {
    expect(() => testDatabaseConfig({ ...process.env, DB_TEST_NAME: name })).toThrow('Unsafe DB_TEST_NAME');
  });

  it('rejects root and shared accounts and malformed ports', () => {
    expect(() => testDatabaseConfig({ ...process.env, DB_TEST_USER: 'root' })).toThrow('DB_TEST_USER');
    expect(() => testDatabaseConfig({ ...process.env, DB_USER: process.env.DB_TEST_USER })).toThrow('DB_TEST_USER');
    expect(() => testDatabaseConfig({ ...process.env, DB_TEST_PORT: '0' })).toThrow('DB_TEST_PORT');
  });

  it('discards a connection to the wrong schema before migrations or seeding', async () => {
    const query = jest.fn().mockResolvedValue([[{ dbName: 'unexpected' }]]);
    const connection = { promise: () => ({ query }), destroy: jest.fn() };
    await expect(verifyTestConnection(connection)).rejects.toThrow('Active database');
    expect(query).toHaveBeenCalledWith('SELECT DATABASE() AS dbName');
    expect(connection.destroy).toHaveBeenCalled();
  });

  it.each([
    { NODE_ENV: 'development' },
    { DB_NAME: 'other' },
    { DB_TEST_NAME: process.env.DB_TEST_NAME === 'other' ? 'changed' : 'other' }
  ])(
    'refuses direct cleanup before acquiring a transaction with unsafe settings %j', async changes => {
      const transaction = jest.spyOn(db.sequelize, 'transaction').mockRejectedValue(new Error('unexpected transaction'));
      jest.replaceProperty(process, 'env', { ...process.env, ...changes });
      await expect(cleanDatabase()).rejects.toThrow(/NODE_ENV|DB_NAME|initialized Sequelize/);
      expect(transaction).not.toHaveBeenCalled();
    }
  );

  it.each(['mismatch', 'unavailable'])('never issues a delete on identity check failure (%s)', async reason => {
    const transaction = {};
    jest.spyOn(db.sequelize, 'transaction').mockImplementation(callback => callback(transaction));
    const query = jest.spyOn(db.sequelize, 'query');
    if (reason === 'mismatch') query.mockResolvedValue([[{ dbName: 'unexpected' }]]);
    else query.mockRejectedValue(new Error('unavailable'));
    const destroy = jest.spyOn(db.Sequelize.Model, 'destroy').mockResolvedValue(0);

    await expect(cleanDatabase()).rejects.toThrow(/Active database|unavailable/);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith('SELECT DATABASE() AS dbName', { transaction });
    expect(destroy).not.toHaveBeenCalled();
  });

  it('cleans an authorized database and rolls back earlier deletes on failure', async () => {
    await cleanDatabase();
    const city = await db.City.create({ name: 'Disposable City' });
    const last = jest.spyOn(db.User, 'destroy').mockRejectedValueOnce(new Error('cleanup interrupted'));
    await expect(cleanDatabase()).rejects.toThrow('cleanup interrupted');
    expect(await db.City.findByPk(city.id)).not.toBeNull();
    last.mockRestore();
    await cleanDatabase();
    expect(await db.City.count()).toBe(0);
  });

  it('refuses a direct helper call in a fresh development process without contacting MySQL', () => {
    const output = execFileSync(process.execPath, ['-e', `
      const db = require('./src/models');
      db.sequelize.transaction = () => { throw Error('unexpected transaction'); };
      require('./tests/helpers/test-helpers').cleanDatabase().catch(error => console.log(error.message));
    `], { cwd: path.join(__dirname, '..'), env: { NODE_ENV: 'development' }, encoding: 'utf8' });
    expect(output).toContain('Test helpers require NODE_ENV=test');
  });

  it('loads the development app without test settings or a test connection', () => {
    const env = { NODE_ENV: 'development', DB_NAME: 'simulateddev' };
    const output = execFileSync(process.execPath, ['-e', `
      require('./src/app');
      console.log(require('./src/models').sequelize.getDatabaseName());
    `], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' });
    expect(output.trim()).toBe('simulateddev');
  });
});
