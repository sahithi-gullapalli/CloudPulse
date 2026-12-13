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
