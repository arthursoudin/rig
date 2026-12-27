import Database from 'better-sqlite3';
import {
  DEFAULT_SETTINGS,
  SCHEMA_SQL,
  SCHEMA_VERSION,
  STARTER_SKILLS,
  STARTER_WORKFLOWS,
} from './schema.js';

export interface CreateDatabaseOptions {
  seedWorkflows?: boolean;
  seedSkills?: boolean;
}

export function seedStarterSkills(db: Database.Database): number {
  const now = new Date().toISOString();
  const insertSkill = db.prepare(`
    INSERT OR IGNORE INTO library_items (
      id, engine, category, name, handle, file_path, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
  `);

  let inserted = 0;
  const tx = db.transaction(() => {
    for (const skill of STARTER_SKILLS) {
      const info = insertSkill.run(
        skill.id,
        skill.engine,
        skill.category,
        skill.name,
        skill.handle,
        JSON.stringify(skill.metadata),
        now
      );
      inserted += info.changes;
    }
  });
  tx();
  return inserted;
}

export function createDatabase(
  dbPath: string,
  options: CreateDatabaseOptions = {}
): Database.Database {
  const { seedWorkflows = true, seedSkills = false } = options;
  const db = new Database(dbPath);

  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  const initTx = db.transaction(() => {
    db.exec(SCHEMA_SQL);

    const now = new Date().toISOString();

    db.prepare(
      `INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)`
    ).run(SCHEMA_VERSION, now);

    const insertSettingIfMissing = db.prepare(
      `INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)`
    );

    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      insertSettingIfMissing.run(key, JSON.stringify(value), now);
    }

    const seededRow = db
      .prepare(`SELECT value FROM settings WHERE key = 'seed_v1_applied'`)
      .get() as { value: string } | undefined;

    if (seedWorkflows && !seededRow) {
      const insertWorkflow = db.prepare(`
        INSERT OR IGNORE INTO workflows (
          id, engine, name, slash_command, description, steps_json, run_count, avg_duration_sec, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      `);

      for (const wf of STARTER_WORKFLOWS) {
        insertWorkflow.run(
          wf.id,
          wf.engine,
          wf.name,
          wf.slash_command,
          wf.description,
          JSON.stringify(wf.steps),
          wf.avg_duration_sec,
          now,
          now
        );
      }

      db.prepare(
        `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('seed_v1_applied', 'true', ?)`
      ).run(now);
    }

    const skillsSeededRow = db
      .prepare(`SELECT value FROM settings WHERE key = 'seed_skills_v1_applied'`)
      .get() as { value: string } | undefined;

    if (seedSkills && !skillsSeededRow) {
      seedStarterSkills(db);
      db.prepare(
        `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('seed_skills_v1_applied', 'true', ?)`
      ).run(now);
    }
  });

  initTx();

  return db;
}
