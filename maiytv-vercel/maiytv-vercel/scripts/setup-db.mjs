import { readFile } from 'node:fs/promises';
import { getDatabase } from '../server/db.js';

const database = getDatabase();
try {
  const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  await database.query(schema);
  console.log('Registration tables are ready.');
} finally {
  await database.end();
}
