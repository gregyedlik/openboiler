// Run only while defro-server is stopped, before reverting to the sql.js release.
// sql.js reads only the main file, so first incorporate and detach the WAL.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
const dataDir = process.argv[2];
if (!dataDir) throw new Error('Usage: node prepare-legacy-rollback.js DATA_DIR');
for (const name of ['readings.db','fuel.db']) {
  const db = new DatabaseSync(path.join(dataDir,name),{timeout:5000});
  try {
    const result = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    if (result.busy) throw new Error(`Database is still in use: ${name}`);
    if (name === 'readings.db') db.exec('PRAGMA user_version=0');
    const mode = db.prepare('PRAGMA journal_mode=DELETE').get().journal_mode;
    if (mode !== 'delete') throw new Error(`Could not leave WAL mode: ${name}`);
  } finally { db.close(); }
}
console.log('Databases are ready for the legacy reader.');
