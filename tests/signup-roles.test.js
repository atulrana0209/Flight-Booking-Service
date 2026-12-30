const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const { ServerConfig } = require('../src/config');
const { User } = require('../src/models');
const { UserService } = require('../src/services');
const { Enums } = require('../src/utils/common');
const { cleanDatabase, createTestUser } = require('./helpers/test-helpers');

const { CUSTOMER, ADMIN } = Enums.USER_ROLES;
const signup = '/api/v1/auth/signup';
const sweep = '/api/v1/bookings/sweep-expired';

describe('Public signup role boundary', () => {
  const credentials = { email: 'signup@example.com', password: randomBytes(16).toString('hex') };
  const registration = { name: 'New Customer', ...credentials };

  beforeEach(cleanDatabase);

  it.each([
    ['omitted role', {}],
    ['explicit customer', { role: CUSTOMER }]
  ])('persists a customer and signs a matching JWT for %s', async (_, fields) => {
    const res = await request(app).post(signup).send({ ...registration, ...fields });
    expect(res.status).toBe(201);
    const stored = await User.findOne({ where: { email: credentials.email } });
    expect(stored.role).toBe(CUSTOMER);
    expect(res.body.data.user).toMatchObject({ id: stored.id, role: CUSTOMER });
    expect(jwt.verify(res.body.data.token, ServerConfig.JWT_SECRET))
      .toMatchObject({ id: stored.id, role: stored.role });
  });

  it.each([ADMIN, 'superadmin', null, [CUSTOMER], { role: CUSTOMER }])(
    'rejects a disallowed role %j before creating an account', async role => {
      const res = await request(app).post(signup).send({ ...registration, role });
      const count = await User.count();
      expect({ status: res.status, count }).toEqual({ status: 400, count: 0 });
      expect(res.body.success).toBe(false);
      expect(res.body.data).not.toHaveProperty('token');
    }
  );

  it('ignores internal fields and authorizes the signed-in account as a customer', async () => {
    const res = await request(app).post(signup).send({
      ...registration, id: 999999, isAdmin: true, status: 'privileged',
      passwordHash: 'ignored', user: { role: ADMIN }
    });
    expect(res.status).toBe(201);
    const stored = await User.findOne({ where: { email: credentials.email } });
    expect(stored.id).not.toBe(999999);
    expect(stored.role).toBe(CUSTOMER);
    expect(await stored.validatePassword(credentials.password)).toBe(true);
    expect(res.body.data.user).not.toHaveProperty('password');

    const login = await request(app).post('/api/v1/auth/signin').send(credentials);
    expect(login.status).toBe(200);
    const { token } = login.body.data;
    expect(jwt.verify(token, ServerConfig.JWT_SECRET)).toMatchObject({ id: stored.id, role: CUSTOMER });
    const auth = { Authorization: `Bearer ${token}` };
    const profile = await request(app).get('/api/v1/auth/me').set(auth);
    expect(profile.status).toBe(200);
    expect(profile.body.data).toMatchObject({ id: stored.id, role: CUSTOMER });
    await request(app).get('/api/v1/bookings').set(auth).expect(200);
    await request(app).post(sweep).set(auth).expect(403);
  });

  it('assigns customer even if a direct service caller supplies admin', async () => {
    const result = await UserService.signup({ ...registration, role: ADMIN });
    const stored = await User.findByPk(result.user.id);
    expect(stored.role).toBe(CUSTOMER);
    expect(jwt.verify(result.token, ServerConfig.JWT_SECRET).role).toBe(CUSTOMER);
  });

  it('preserves a trusted admin through duplicate signup and permits the admin sweep', async () => {
    const { user } = await createTestUser({ ...registration, role: ADMIN });
    const duplicate = await request(app).post(signup).send(registration);
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.message).toMatch(/already exists/i);
    expect((await user.reload()).role).toBe(ADMIN);
    const login = await request(app).post('/api/v1/auth/signin').send(credentials);
    expect(login.status).toBe(200);
    await request(app).post(sweep).set('Authorization', `Bearer ${login.body.data.token}`).expect(200);
  });
});
