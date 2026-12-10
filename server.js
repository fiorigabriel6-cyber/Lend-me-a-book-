const app = require('./src/app');
const { env } = require('./src/config/env');
const { pool } = require('./src/config/db');
const { startRemindersJob } = require('./src/jobs/remindersJob');

const server = app.listen(env.PORT, () => {
  console.log(`Lend me a book API listening on port ${env.PORT}`);
});

const reminderJob = startRemindersJob();

async function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  reminderJob?.stop();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
