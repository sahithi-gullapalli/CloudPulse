const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Service = require('../models/Service');
const Incident = require('../models/Incident');
const Activity = require('../models/Activity');

const { ROLES } = User;

async function seed() {
  const demoAdmin = await User.findOne({ email: 'admin@cloudpulse.dev' });
  if (!demoAdmin) {
    await User.create({
      name: 'Demo Admin',
      email: 'admin@cloudpulse.dev',
      passwordHash: await bcrypt.hash('password123', 10),
      role: 'admin',
    });
  } else if (demoAdmin.role !== 'admin') {
    await User.updateOne({ _id: demoAdmin._id }, { $set: { role: 'admin' } });
  }
  for (const name of ['Checkout API', 'Auth Service', 'Primary Database']) {
    await Service.updateOne({ name }, { name }, { upsert: true });
  }
}

async function migrateUserRoles() {
  await User.updateMany(
    { role: { $nin: ROLES } },
    { $set: { role: 'viewer' } }
  );
}

async function validateTransactionSupport() {
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid') {
    throw new Error(
      'MongoDB transactions require a replica set or sharded cluster; configure MONGO_URI accordingly'
    );
  }
}

function getTemporaryReplSetOptions(platform = process.platform) {
  const replSet = { count: 1 };
  if (platform === 'win32') {
    replSet.spawn = { detached: true, windowsHide: true };
  }
  return { replSet };
}

async function connectDB() {
  let uri = process.env.MONGO_URI;
  const production = process.env.NODE_ENV === 'production';
  if (production && (typeof uri !== 'string' || !uri.trim())) {
    throw new Error('MONGO_URI is required in production; temporary MongoDB is disabled');
  }

  const temporary = !uri;
  let temporaryReplSet;
  let cleanupPromise;

  const cleanup = () => {
    if (!cleanupPromise) {
      cleanupPromise = (async () => {
        const errors = [];
        try {
          await mongoose.disconnect();
        } catch (err) {
          errors.push(err);
        }

        if (temporaryReplSet) {
          try {
            const replSet = temporaryReplSet;
            const stopped = await replSet.stop();
            if (stopped === false) {
              throw new Error('Temporary MongoDB replica set did not stop cleanly');
            }
            temporaryReplSet = undefined;
          } catch (err) {
            errors.push(err);
          }
        }

        if (errors.length === 1) throw errors[0];
        if (errors.length > 1) {
          throw new AggregateError(errors, 'Database cleanup failed');
        }
      })();
    }
    return cleanupPromise;
  };

  try {
    if (temporary) {
      const { MongoMemoryReplSet } = require('mongodb-memory-server');
      console.log('Starting temporary database (first run downloads MongoDB)...');
      temporaryReplSet = await MongoMemoryReplSet.create(getTemporaryReplSetOptions());
      uri = temporaryReplSet.getUri('cloudpulse');
    }

    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 10000,
    });
    await Promise.all([User, Service, Incident, Activity].map((m) => m.init()));
    await validateTransactionSupport();
    await migrateUserRoles();
    if (!production && (temporary || process.env.SEED_DEMO === 'true')) await seed();
  } catch (err) {
    try {
      await cleanup();
    } catch (cleanupError) {
      throw new AggregateError(
        [err, cleanupError],
        'Database startup and cleanup failed'
      );
    }
    throw err;
  }

  return {
    temporary,
    close: cleanup,
  };
}

module.exports = connectDB;
module.exports.getTemporaryReplSetOptions = getTemporaryReplSetOptions;
