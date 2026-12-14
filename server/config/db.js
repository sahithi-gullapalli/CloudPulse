const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Service = require('../models/Service');
const Incident = require('../models/Incident');
const Activity = require('../models/Activity');
const MonitoringCheck = require('../models/MonitoringCheck');
const Alert = require('../models/Alert');
const MonitoringConfig = require('../models/MonitoringConfig');
const MonitoringEpisode = require('../models/MonitoringEpisode');
const crypto = require('crypto');

const { ROLES } = User;
const SYSTEM_ACTOR_EMAIL = User.SYSTEM_ACCOUNT_EMAIL;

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
    await Service.updateOne(
      { name, isActive: true },
      {
        $setOnInsert: {
          name,
          description: '',
          provider: 'other',
          environment: 'development',
          healthStatus: 'operational',
          isActive: true,
        },
      },
      { upsert: true, collation: Service.NAME_COLLATION }
    );
  }
}

async function migrateServices() {
  const db = mongoose.connection.db;
  const collectionName = Service.collection.collectionName;
  const collectionExists = await db
    .listCollections({ name: collectionName }, { nameOnly: true })
    .hasNext();

  if (!collectionExists) await db.createCollection(collectionName);

  const invalidEnvironments = await Service.aggregate([
    {
      $match: {
        $expr: {
          $not: [
            {
              $in: [
                { $ifNull: ['$environment', null] },
                Service.ENVIRONMENTS,
              ],
            },
          ],
        },
      },
    },
    { $project: { _id: 1, environment: 1 } },
  ]).exec();

  if (invalidEnvironments.length) {
    const affectedServices = invalidEnvironments
      .map((service) => {
        const environment = Object.prototype.hasOwnProperty.call(service, 'environment')
          ? JSON.stringify(service.environment)
          : '<missing>';
        return `${service._id} (environment: ${environment})`;
      })
      .join(', ');
    throw new Error(
      `Cannot migrate services: explicitly assign environment (${Service.ENVIRONMENTS.join(', ')}) for service IDs: ${affectedServices}`
    );
  }

  const collisions = await Service.aggregate([
    { $match: { isActive: { $ne: false } } },
    { $set: { normalizedName: { $trim: { input: '$name' } } } },
    {
      $group: {
        _id: '$normalizedName',
        names: { $addToSet: '$name' },
        serviceIds: { $push: '$_id' },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
  ]).collation(Service.NAME_COLLATION).exec();

  if (collisions.length) {
    const details = collisions
      .map((collision) => `${collision.names.join(', ')} (${collision.serviceIds.join(', ')})`)
      .join('; ');
    throw new Error(
      `Cannot migrate services: active service names collide case-insensitively: ${details}`
    );
  }

  const collection = Service.collection;
  const indexes = await collection.listIndexes().toArray();
  for (const index of indexes) {
    const keys = Object.keys(index.key || {});
    const isSingleNameUniqueIndex =
      keys.length === 1 && index.key.name === 1 && index.unique === true;
    const isCurrentIndex =
      index.name === Service.ACTIVE_NAME_INDEX &&
      keys.length === 1 &&
      index.key.name === 1 &&
      index.unique === true &&
      index.partialFilterExpression &&
      index.partialFilterExpression.isActive === true &&
      index.collation &&
      index.collation.locale === Service.NAME_COLLATION.locale &&
      index.collation.strength === Service.NAME_COLLATION.strength;

    if (
      (isSingleNameUniqueIndex || index.name === Service.ACTIVE_NAME_INDEX) &&
      !isCurrentIndex
    ) {
      await collection.dropIndex(index.name);
    }
  }

  await collection.updateMany({}, [
    {
      $set: {
        name: { $trim: { input: '$name' } },
        description: { $ifNull: ['$description', ''] },
        provider: { $ifNull: ['$provider', 'other'] },
        healthStatus: { $ifNull: ['$healthStatus', 'operational'] },
        isActive: { $ifNull: ['$isActive', true] },
        incidentReferenceVersion: { $ifNull: ['$incidentReferenceVersion', 0] },
      },
    },
  ]);
  await Service.createIndexes();
}

async function migrateUserRoles() {
  await User.updateMany(
    { role: { $nin: ROLES } },
    { $set: { role: 'viewer' } }
  );
}

async function ensureMonitoringIndexes() {
  await Promise.all(
    [MonitoringCheck, Alert, MonitoringConfig, MonitoringEpisode]
      .map((model) => model.createIndexes())
  );
}

async function ensureMonitoringActor() {
  const existing = await User.findOne({ email: SYSTEM_ACTOR_EMAIL })
    .select('+passwordHash +isSystem');
  if (existing) {
    if (!existing.isSystem || existing.role !== 'viewer' || existing.name !== 'CloudPulse Monitoring') {
      existing.isSystem = true;
      existing.role = 'viewer';
      existing.name = 'CloudPulse Monitoring';
      await existing.save();
    }
    return existing;
  }

  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
  return User.create({
    name: 'CloudPulse Monitoring',
    email: SYSTEM_ACTOR_EMAIL,
    passwordHash,
    role: 'viewer',
    isSystem: true,
  });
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
    await Promise.all(
      [User, Incident, Activity, MonitoringCheck, Alert, MonitoringConfig, MonitoringEpisode]
        .map((model) => model.init())
    );
    await validateTransactionSupport();
    await migrateUserRoles();
    await migrateServices();
    await ensureMonitoringIndexes();
    await ensureMonitoringActor();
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
module.exports.SYSTEM_ACTOR_EMAIL = SYSTEM_ACTOR_EMAIL;
