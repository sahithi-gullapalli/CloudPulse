require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const connectDB = require('./config/db');
const errorHandler = require('./middleware/errorHandler');
const { failure } = require('./utils/apiResponse');

const INSECURE_SECRETS = new Set([
  'change-me',
  'changeme',
  'development',
  'jwt-secret',
  'password',
  'secret',
]);

function configureJwtSecret() {
  const configured = typeof process.env.JWT_SECRET === 'string'
    ? process.env.JWT_SECRET.trim()
    : '';

  if (process.env.NODE_ENV === 'production') {
    if (!configured || configured.length < 32 || INSECURE_SECRETS.has(configured.toLowerCase())) {
      throw new Error('Production requires a strong JWT_SECRET of at least 32 characters');
    }
  } else if (!configured) {
    process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  } else {
    process.env.JWT_SECRET = configured;
  }
}

function createApp() {
  configureJwtSecret();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', require('./routes/apiRoutes'));
  app.use('/api/services', require('./routes/serviceRoutes'));
  app.use('/api/incidents', require('./routes/incidentRoutes'));
  app.use((req, res) => failure(res, 404, 'Not found'));
  app.use(errorHandler);
  return app;
}

async function startServer(options = {}) {
  const app = options.app || createApp();
  const connect = options.connectDB || connectDB;
  const database = await connect();
  const port = options.port === undefined
    ? Number.parseInt(process.env.PORT || '5000', 10)
    : options.port;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    await database.close();
    throw new Error('PORT must be a valid port number');
  }

  let httpServer;
  try {
    httpServer = await new Promise((resolve, reject) => {
      const server = app.listen(port, () => resolve(server));
      server.once('error', reject);
    });
  } catch (err) {
    await database.close();
    throw err;
  }

  let shutdownPromise;
  let shutdownRequested = false;
  const shutdown = () => {
    if (shutdownRequested) return;
    shutdownRequested = true;
    close().then(
      () => {
        process.exitCode = 0;
      },
      (err) => {
        console.error('Graceful shutdown failed:', err.message);
        process.exitCode = 1;
      }
    );
  };
  const removeSignalHandlers = () => {
    process.removeListener('SIGTERM', shutdown);
    process.removeListener('SIGINT', shutdown);
  };
  const close = () => {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        let httpCloseError;
        try {
          await new Promise((resolve, reject) => {
            httpServer.close((err) => err ? reject(err) : resolve());
          });
        } catch (err) {
          httpCloseError = err;
        }

        try {
          await database.close();
        } catch (databaseCloseError) {
          if (httpCloseError) {
            throw new AggregateError(
              [httpCloseError, databaseCloseError],
              'HTTP server and database shutdown failed'
            );
          }
          throw databaseCloseError;
        }

        if (httpCloseError) throw httpCloseError;
      })().finally(removeSignalHandlers);
    }
    return shutdownPromise;
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  const address = httpServer.address();
  const actualPort = address && typeof address === 'object' ? address.port : port;
  console.log(`API ready on http://localhost:${actualPort}`);
  return { app, httpServer, database, close };
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Startup failed:', err.message);
    process.exitCode = 1;
  });
}

module.exports = { createApp, startServer };
