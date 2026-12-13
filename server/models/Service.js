const mongoose = require('mongoose');

module.exports = mongoose.model(
  'Service',
  new mongoose.Schema({ name: { type: String, required: true, unique: true } })
);
