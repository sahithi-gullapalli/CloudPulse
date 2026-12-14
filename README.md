# CloudPulse (starter)

Needs Node.js 18.11 or newer. Open this folder in VS Code and use two terminals.

Terminal 1:

    cd server
    npm install
    npm run dev

Wait for "API ready". The first run downloads MongoDB, which can take a few minutes.

Terminal 2:

    cd client
    npm install
    npm run dev

Open http://localhost:5173 and sign in with admin@cloudpulse.dev / password123.

## Keeping your data
By default the database is temporary and resets when the server restarts.
To keep data, copy server/.env.example to server/.env, set MONGO_URI
(MongoDB Atlas, or a local replica set), JWT_SECRET, and SEED_DEMO=true.

Demo login is for local testing only.

## Simulated monitoring

Monitoring is disabled for each service until an Admin enables it in the monitoring
configuration API. Enabled services are evaluated using simulated metrics only;
these values are not cloud-provider telemetry. The evaluation loop runs once at
startup and then schedules each next run after the previous run completes.
`MONITORING_INTERVAL_MS` controls the delay between evaluations (default: 30000).

Run one backend instance at a time. Multiple instances can create duplicate
evaluations and require distributed coordination, which CloudPulse does not yet
provide. Monitoring recovery resolves alerts and restores service health after
two consecutive healthy checks; it does not resolve or reopen incidents.
