const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const connectDB = require('../config/db');
const User = require('../models/User');
const { createApp } = require('../server');

async function listen(app) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => resolve(server));
    server.once('error', reject);
  });
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((err) => err ? reject(err) : resolve());
  });
}

async function send(baseUrl, method, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return {
    status: response.status,
    json: await response.json(),
    retryAfter: response.headers.get('retry-after'),
  };
}

test('registration validates input, creates a safe Viewer, and preserves login behavior', {
  timeout: 120000,
}, async (t) => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    jwtSecret: process.env.JWT_SECRET,
    mongoUri: process.env.MONGO_URI,
  };
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'cloudpulse-registration-test-secret-at-least-32-characters';
  delete process.env.MONGO_URI;

  const database = await connectDB();
  const server = await listen(createApp());
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    try {
      await closeServer(server);
      await database.close();
    } finally {
      if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous.nodeEnv;
      if (previous.jwtSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previous.jwtSecret;
      if (previous.mongoUri === undefined) delete process.env.MONGO_URI;
      else process.env.MONGO_URI = previous.mongoUri;
    }
  });

  const missing = await send(baseUrl, 'POST', '/api/auth/register', {
    email: 'new.user@example.test',
  });
  assert.equal(missing.status, 400);
  assert.ok(missing.json.errors.some((error) => error.field === 'name'));
  assert.ok(missing.json.errors.some((error) => error.field === 'password'));

  const invalidEmail = await send(baseUrl, 'POST', '/api/auth/register', {
    name: 'New User',
    email: 'not-an-email',
    password: 'StrongPass123',
  });
  assert.equal(invalidEmail.status, 400);
  assert.ok(invalidEmail.json.errors.some((error) => error.field === 'email'));

  for (const password of ['short1A', 'alllowercase1', 'ALLUPPERCASE1', 'NoDigitsHere']) {
    const weakPassword = await send(baseUrl, 'POST', '/api/auth/register', {
      name: 'New User',
      email: `weak-${password.length}-${password.slice(0, 2)}@example.test`,
      password,
    });
    assert.equal(weakPassword.status, 400);
    assert.ok(weakPassword.json.errors.some((error) => error.field === 'password'));
  }

  const privilegedAttempt = await send(baseUrl, 'POST', '/api/auth/register', {
    name: 'Attempted Admin',
    email: 'attempted-admin@example.test',
    password: 'StrongPass123',
    role: 'admin',
    isSystem: true,
  });
  assert.equal(privilegedAttempt.status, 400);
  assert.equal(
    await User.exists({ email: 'attempted-admin@example.test' }),
    null
  );

  const reservedAccountAttempt = await send(baseUrl, 'POST', '/api/auth/register', {
    name: 'System Account',
    email: `  ${User.SYSTEM_ACCOUNT_EMAIL.toUpperCase()} `,
    password: 'StrongPass123',
  });
  assert.equal(reservedAccountAttempt.status, 400);
  assert.ok(reservedAccountAttempt.json.errors.some((error) => error.field === 'email'));

  const registered = await send(baseUrl, 'POST', '/api/auth/register', {
    name: '  New Cloud User  ',
    email: '  New.User@Example.Test ',
    password: 'StrongPass123',
  });
  assert.equal(registered.status, 201);
  assert.equal(registered.json.success, true);
  assert.deepEqual(registered.json.data.user, {
    id: registered.json.data.user.id,
    name: 'New Cloud User',
    email: 'new.user@example.test',
    role: 'viewer',
  });
  assert.equal('password' in registered.json.data.user, false);
  assert.equal('passwordHash' in registered.json.data.user, false);

  const storedUser = await User.findById(registered.json.data.user.id).select('+passwordHash +isSystem');
  assert.equal(storedUser.role, 'viewer');
  assert.equal(storedUser.isSystem, false);
  assert.notEqual(storedUser.passwordHash, 'StrongPass123');
  assert.equal(await bcrypt.compare('StrongPass123', storedUser.passwordHash), true);

  const duplicate = await send(baseUrl, 'POST', '/api/auth/register', {
    name: 'Duplicate User',
    email: 'NEW.USER@example.test',
    password: 'StrongPass123',
  });
  assert.equal(duplicate.status, 409);

  const limitedRegistration = await send(baseUrl, 'POST', '/api/auth/register', {
    name: 'Rate Limited User',
    email: 'rate-limited@example.test',
    password: 'StrongPass123',
  });
  assert.equal(limitedRegistration.status, 429);
  assert.equal(limitedRegistration.json.success, false);
  assert.equal(limitedRegistration.json.message, 'Too many requests. Please try again later.');
  assert.deepEqual(limitedRegistration.json.errors, []);
  assert.ok(Number(limitedRegistration.retryAfter) > 0);

  const login = await send(baseUrl, 'POST', '/api/auth/login', {
    email: 'NEW.USER@example.test',
    password: 'StrongPass123',
  });
  assert.equal(login.status, 200);
  assert.equal(login.json.data.user.role, 'viewer');
  assert.ok(login.json.data.token);

  for (let attempt = 0; attempt < 9; attempt += 1) {
    const invalidLogin = await send(baseUrl, 'POST', '/api/auth/login', {
      email: 'new.user@example.test',
      password: 'WrongPassword123',
    });
    assert.equal(invalidLogin.status, 401);
  }
  const limitedLogin = await send(baseUrl, 'POST', '/api/auth/login', {
    email: 'new.user@example.test',
    password: 'WrongPassword123',
  });
  assert.equal(limitedLogin.status, 429);
  assert.equal(limitedLogin.json.success, false);
  assert.equal(limitedLogin.json.message, 'Too many requests. Please try again later.');
  assert.deepEqual(limitedLogin.json.errors, []);
  assert.ok(Number(limitedLogin.retryAfter) > 0);
});
