import { getDatabase } from '../server/db.js';
import { registrationHandler } from '../server/site.js';

export default {
  fetch: registrationHandler(false, (sql, values) => getDatabase().query(sql, values)),
};
