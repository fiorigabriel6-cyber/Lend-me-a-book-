const fs = require('node:fs/promises');
const path = require('node:path');
const { pool } = require('../src/config/db');

async function migrate() {
  const schema = await fs.readFile(path.join(__dirname, '..', 'docs', 'schema.sql'), 'utf8');
  await pool.query(schema);
  console.log('Database schema migrated');
  await pool.end();
}

migrate().catch(async error => {
  console.error(error);
  await pool.end();
  process.exit(1);
});
