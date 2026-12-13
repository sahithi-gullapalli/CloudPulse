const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Service = require('../models/Service');
const Incident = require('../models/Incident');
const Activity = require('../models/Activity');

async function seed() {
  if (!(await User.exists({ email: 'admin@cloudpulse.dev' }))) {
    await User.create({
      name: 'Demo Admin',
      email: 'admin@cloudpulse.dev',
      passwordHash: await bcrypt.hash('password123', 10),
    });
  }
  for (const name of ['Checkout API', 'Auth Service', 'Primary Database']) {
    await Service.updateOne({ name }, { name }, { upsert: true });
  }
}

module.exports = async function connectDB() {
  let uri = process.env.MONGO_URI;
  const temporary = !uri;
  if (temporary) {
    const { MongoMemoryReplSet } = require('mongodb-memory-server');
    console.log('Starting temporary database (first run downloads MongoDB)...');
    const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    uri = replSet.getUri('cloudpulse');
  }
  await mongoose.connect(uri);
  await Promise.all([User, Service, Incident, Activity].map((m) => m.init()));
  if (temporary || process.env.SEED_DEMO === 'true') await seed();
};
