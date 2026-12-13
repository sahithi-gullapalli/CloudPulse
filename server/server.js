require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const connectDB = require('./config/db');
const errorHandler = require('./middleware/errorHandler');

// Without a configured secret, sign-ins reset on each restart
process.env.JWT_SECRET ||= crypto.randomBytes(32).toString('hex');

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use('/api', require('./routes/apiRoutes'));
app.use('/api/incidents', require('./routes/incidentRoutes'));
app.use(errorHandler);

const port = process.env.PORT || 5000;
connectDB()
  .then(() => app.listen(port, () => console.log(`API ready on http://localhost:${port}`)))
  .catch((err) => {
    console.error('Startup failed:', err.message);
    process.exit(1);
  });
