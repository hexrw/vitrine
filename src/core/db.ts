// The one place that knows the store is SQLite: opening it, migrations,
// transactions. Everything else goes through Drizzle and stays portable.
import { type Changes, Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import { makeDataFolder } from './data-folder.ts';
import { thumbnailSize } from './media.ts';
import { dbPath, filesDir } from './paths.ts';
import { forgetThrowawayProjects } from './projects.ts';
import * as schema from './schema.ts';
import { backfillWork } from './work.ts';

/** SQL to run, or code for data that SQL alone cannot work out. */
type Migration = string | ((db: Db) => void);

/**
 * What was removed for good (step 46). Early steps run today's code, and the backfill asks these
 * tables, so a store that old gets them before those steps run too (addLaterColumns).
 */
const REMOVED_TABLES = `CREATE TABLE IF NOT EXISTS removed_sessions (id TEXT PRIMARY KEY, removed_at INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS removed_work_items (
     ref TEXT PRIMARY KEY, key TEXT NOT NULL, tracker TEXT NOT NULL, host TEXT,
     removed_at INTEGER NOT NULL);`;

// Each entry runs once, in order, in its own transaction; PRAGMA user_version
// records how far a database has got. Never edit an entry that has shipped:
// add a new one, and mirror it in schema.ts (tests/model.test.ts compares them).
export const MIGRATIONS: readonly Migration[] = [
  `CREATE TABLE IF NOT EXISTS sessions (
     id TEXT PRIMARY KEY, name TEXT, cwd TEXT, project TEXT, ticket TEXT, status TEXT,
     waiting_for TEXT, pid INTEGER, host TEXT, branch TEXT, pr_url TEXT, summary TEXT,
     started_at INTEGER, updated_at INTEGER, ended_at INTEGER, archived INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE IF NOT EXISTS objects (
     key TEXT PRIMARY KEY, sha256 TEXT, size INTEGER, mime TEXT, created_at INTEGER);
   CREATE TABLE IF NOT EXISTS items (
     id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, kind TEXT NOT NULL,
     title TEXT, caption TEXT, object_key TEXT, poster_key TEXT, url TEXT, body TEXT, meta TEXT,
     created_at INTEGER);
   CREATE INDEX IF NOT EXISTS items_session ON items (session_id, created_at);
   CREATE TABLE IF NOT EXISTS history_files (path TEXT PRIMARY KEY, mtime INTEGER, size INTEGER);`,
  `ALTER TABLE items ADD COLUMN section TEXT;
   ALTER TABLE items ADD COLUMN thumb_key TEXT;
   ALTER TABLE items ADD COLUMN width INTEGER;
   ALTER TABLE items ADD COLUMN height INTEGER;`,
  // Session activity, read from Claude Code's transcripts (src/core/indexer.ts).
  `CREATE TABLE IF NOT EXISTS transcripts (
     path TEXT PRIMARY KEY, session_id TEXT NOT NULL, agent_id TEXT,
     byte_offset INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0, mtime INTEGER,
     head TEXT, state TEXT, lines INTEGER NOT NULL DEFAULT 0, malformed INTEGER NOT NULL DEFAULT 0,
     indexed_at INTEGER);
   CREATE INDEX IF NOT EXISTS transcripts_session ON transcripts (session_id);
   CREATE TABLE IF NOT EXISTS activity (
     session_id TEXT PRIMARY KEY, version INTEGER NOT NULL, cwd TEXT, branch TEXT,
     first_prompt TEXT, first_prompt_at INTEGER, prompts INTEGER NOT NULL DEFAULT 0,
     last_message TEXT, last_message_at INTEGER, recap TEXT, recap_at INTEGER,
     started_at INTEGER, ended_at INTEGER, active_ms INTEGER NOT NULL DEFAULT 0,
     work_ms INTEGER NOT NULL DEFAULT 0, models TEXT, tools TEXT,
     tool_calls INTEGER NOT NULL DEFAULT 0, subagents INTEGER NOT NULL DEFAULT 0,
     commits INTEGER NOT NULL DEFAULT 0, events INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER);
   CREATE TABLE IF NOT EXISTS activity_events (
     id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, at INTEGER NOT NULL,
     kind TEXT NOT NULL, text TEXT, ref TEXT, status TEXT, detail TEXT,
     runs INTEGER NOT NULL DEFAULT 1, agent_id TEXT);
   CREATE INDEX IF NOT EXISTS activity_events_session ON activity_events (session_id, at);
   CREATE TABLE IF NOT EXISTS activity_files (
     session_id TEXT NOT NULL, path TEXT NOT NULL, edits INTEGER NOT NULL DEFAULT 0,
     created INTEGER NOT NULL DEFAULT 0, first_at INTEGER, last_at INTEGER,
     PRIMARY KEY (session_id, path));
   CREATE TABLE IF NOT EXISTS activity_refs (
     session_id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, label TEXT,
     created INTEGER NOT NULL DEFAULT 0, mentions INTEGER NOT NULL DEFAULT 1,
     first_at INTEGER, last_at INTEGER, PRIMARY KEY (session_id, kind, value));`,
  // The work model: projects, work items, pull requests and their links; what
  // the owner keeps per session (pin, last view, cover, item order, trash);
  // work records; settings. Items are rebuilt to declare their foreign key.
  `INSERT INTO sessions (id, status, archived)
     SELECT DISTINCT session_id, 'ended', 0 FROM items
     WHERE session_id NOT IN (SELECT id FROM sessions);
   CREATE TABLE items_next (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     kind TEXT NOT NULL, title TEXT, caption TEXT, object_key TEXT, poster_key TEXT, url TEXT,
     body TEXT, meta TEXT, created_at INTEGER, section TEXT, thumb_key TEXT, width INTEGER,
     height INTEGER, position INTEGER NOT NULL DEFAULT 0, trashed_at INTEGER);
   INSERT INTO items_next (id, session_id, kind, title, caption, object_key, poster_key, url, body,
       meta, created_at, section, thumb_key, width, height, position)
     SELECT id, session_id, kind, title, caption, object_key, poster_key, url, body, meta,
       created_at, section, thumb_key, width, height,
       ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY created_at, id)
     FROM items;
   DELETE FROM sqlite_sequence WHERE name = 'items_next';
   INSERT INTO sqlite_sequence (name, seq) SELECT 'items_next', MAX(
       COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'items'), 0),
       COALESCE((SELECT MAX(id) FROM items_next), 0));
   DROP TABLE items;
   ALTER TABLE items_next RENAME TO items;
   CREATE INDEX items_session ON items (session_id, created_at);
   CREATE TABLE projects (
     id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, forge TEXT, forge_host TEXT,
     repo_path TEXT, remote_url TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE UNIQUE INDEX projects_repo ON projects (forge_host, repo_path);
   CREATE TABLE project_roots (
     host TEXT NOT NULL, path TEXT NOT NULL,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     worktree INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
     PRIMARY KEY (host, path));
   CREATE INDEX project_roots_project ON project_roots (project_id);
   CREATE TABLE work_items (
     id TEXT PRIMARY KEY NOT NULL, ref TEXT NOT NULL, tracker TEXT NOT NULL, host TEXT,
     scope TEXT, key TEXT NOT NULL, number INTEGER, url TEXT,
     project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
     title TEXT, state TEXT, state_category TEXT, type TEXT, fetched_at INTEGER,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE UNIQUE INDEX work_items_ref ON work_items (ref);
   CREATE INDEX work_items_project ON work_items (project_id);
   CREATE TABLE pull_requests (
     id TEXT PRIMARY KEY NOT NULL, forge TEXT NOT NULL, host TEXT NOT NULL,
     repo_path TEXT NOT NULL, number INTEGER NOT NULL, url TEXT NOT NULL,
     project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
     title TEXT, state TEXT, ci_state TEXT, review_state TEXT, source_branch TEXT,
     target_branch TEXT, fetched_at INTEGER, created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL);
   CREATE UNIQUE INDEX pull_requests_number ON pull_requests (host, repo_path, number);
   CREATE INDEX pull_requests_project ON pull_requests (project_id);
   CREATE TABLE session_work_items (
     session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     work_item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
     main INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL, created_at INTEGER NOT NULL,
     PRIMARY KEY (session_id, work_item_id));
   CREATE INDEX session_work_items_item ON session_work_items (work_item_id);
   CREATE TABLE session_pull_requests (
     session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     pull_request_id TEXT NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
     main INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0,
     source TEXT NOT NULL, created_at INTEGER NOT NULL,
     PRIMARY KEY (session_id, pull_request_id));
   CREATE INDEX session_pull_requests_pr ON session_pull_requests (pull_request_id);
   CREATE TABLE work_item_pull_requests (
     work_item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
     pull_request_id TEXT NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
     source TEXT NOT NULL, created_at INTEGER NOT NULL,
     PRIMARY KEY (work_item_id, pull_request_id));
   CREATE INDEX work_item_pull_requests_pr ON work_item_pull_requests (pull_request_id);
   CREATE TABLE work_records (
     id TEXT PRIMARY KEY NOT NULL,
     session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     kind TEXT NOT NULL, state TEXT NOT NULL, text TEXT NOT NULL, data TEXT,
     position INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, updated_by TEXT NOT NULL,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, closed_at INTEGER);
   CREATE INDEX work_records_session ON work_records (session_id, kind);
   CREATE TABLE work_record_evidence (
     record_id TEXT NOT NULL REFERENCES work_records(id) ON DELETE CASCADE,
     item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL, PRIMARY KEY (record_id, item_id));
   CREATE INDEX work_record_evidence_item ON work_record_evidence (item_id);
   CREATE TABLE settings (
     key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
   ALTER TABLE sessions ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
   ALTER TABLE sessions ADD COLUMN pinned_at INTEGER;
   ALTER TABLE sessions ADD COLUMN viewed_at INTEGER;
   ALTER TABLE sessions ADD COLUMN cover_item_id INTEGER REFERENCES items(id) ON DELETE SET NULL;
   ALTER TABLE sessions ADD COLUMN task_type TEXT;
   ALTER TABLE sessions ADD COLUMN task_type_by TEXT;
   ALTER TABLE sessions ADD COLUMN task_type_at INTEGER;`,
  // Projects, work items and pull requests from what sessions already name,
  // and everything that exists at the upgrade counts as seen by the owner.
  (db) => {
    db.update(schema.sessions).set({ viewedAt: Date.now() }).run();
    backfillWork(db);
  },
  // What Claude Code records natively, read from transcripts: reports, the
  // task list, the person's decisions, tokens and time per day; and when a
  // live session's status last changed. activity.version moves on with it,
  // so every transcript is read again.
  `ALTER TABLE sessions ADD COLUMN status_at INTEGER;
   ALTER TABLE activity ADD COLUMN turns INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE activity ADD COLUMN report TEXT;
   ALTER TABLE activity ADD COLUMN report_at INTEGER;
   ALTER TABLE activity ADD COLUMN report_turn_at INTEGER;
   CREATE TABLE activity_reports (
     id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, at INTEGER NOT NULL,
     turn_at INTEGER, text TEXT NOT NULL);
   CREATE INDEX activity_reports_session ON activity_reports (session_id, at);
   CREATE TABLE activity_tasks (
     session_id TEXT NOT NULL, task_id TEXT NOT NULL, subject TEXT NOT NULL, active_form TEXT,
     description TEXT, status TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
     source TEXT NOT NULL, created_at INTEGER, changed_at INTEGER, started_at INTEGER,
     completed_at INTEGER, PRIMARY KEY (session_id, task_id));
   CREATE TABLE activity_decisions (
     id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, key TEXT NOT NULL,
     kind TEXT NOT NULL, outcome TEXT NOT NULL, asked_at INTEGER, at INTEGER, tool TEXT,
     text TEXT, detail TEXT, agent_id TEXT);
   CREATE UNIQUE INDEX activity_decisions_key ON activity_decisions (session_id, key);
   CREATE TABLE activity_usage (
     session_id TEXT NOT NULL, day TEXT NOT NULL, model TEXT NOT NULL,
     subagent INTEGER NOT NULL DEFAULT 0, replies INTEGER NOT NULL DEFAULT 0,
     input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0,
     cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (session_id, day, model, subagent));
   CREATE INDEX activity_usage_day ON activity_usage (day);
   CREATE TABLE activity_days (
     session_id TEXT NOT NULL, day TEXT NOT NULL, active_ms INTEGER NOT NULL DEFAULT 0,
     work_ms INTEGER NOT NULL DEFAULT 0, turns INTEGER NOT NULL DEFAULT 0,
     prompts INTEGER NOT NULL DEFAULT 0, first_at INTEGER, last_at INTEGER,
     PRIMARY KEY (session_id, day));
   CREATE INDEX activity_days_day ON activity_days (day);`,
  // The provider sync's outcome per record (src/core/sync.ts), and each
  // thumbnail's own size: LATER_COLUMNS, added only where missing.
  (db) => addLaterColumns(db.sqlite),
  // Thumbnails made before their size was kept: worked out from the image's
  // size the way imageThumbnail cuts and scales it.
  (db) => {
    const rows = db.sqlite
      .query(
        'SELECT id, width, height FROM items WHERE thumb_key IS NOT NULL AND width > 0 AND height > 0',
      )
      .all() as { id: number; width: number; height: number }[];
    const set = db.sqlite.query('UPDATE items SET thumb_width = ?, thumb_height = ? WHERE id = ?');
    for (const row of rows) {
      const size = thumbnailSize(row.width, row.height);
      set.run(size.width, size.height, row.id);
    }
  },
  // Agent time (the session's and its subagents' working time together), and
  // the ticket keys a project's own issues go by (WEB-142 for issue #142):
  // LATER_COLUMNS, added only where missing.
  (db) => addLaterColumns(db.sqlite),
  // Sessions the session daemon runs or can run (src/core/hosted.ts).
  `CREATE TABLE hosted_sessions (
     id TEXT PRIMARY KEY NOT NULL, title TEXT, cwd TEXT NOT NULL, claude_session_id TEXT,
     backing TEXT NOT NULL DEFAULT 'terminal', state TEXT NOT NULL,
     position INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL, origin_ref TEXT, pid INTEGER,
     exit_code INTEGER, cols INTEGER, rows INTEGER, created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL, started_at INTEGER, exited_at INTEGER,
     last_attached_at INTEGER);
   CREATE INDEX hosted_sessions_claude ON hosted_sessions (claude_session_id);`,
  // A session's start is its earliest known moment: the first line of its
  // transcript, not the process a resume started (kept apart now as
  // process_started_at); when a prompt was last submitted to a hosted session,
  // and how its process last ended: LATER_COLUMNS, added only where missing.
  (db) => {
    addLaterColumns(db.sqlite);
    db.sqlite.exec(
      `UPDATE sessions SET started_at = (SELECT a.started_at FROM activity a WHERE a.session_id = sessions.id)
       WHERE EXISTS (SELECT 1 FROM activity a WHERE a.session_id = sessions.id
         AND a.started_at IS NOT NULL AND (sessions.started_at IS NULL OR a.started_at < sessions.started_at))`,
    );
  },
  // Projects made for throwaway folders (in /tmp or the system's temporary directory), which no
  // longer get one: those all of whose folders are throwaway go, their sessions stay without one.
  (db) => {
    forgetThrowawayProjects(db);
  },
  // Action items and record versions: a record's handle (key) and who closed it
  // (LATER_COLUMNS, added only where missing), and each version of a record. Every record gets
  // its first version: what it says today. Running it again changes nothing.
  (db) => {
    addLaterColumns(db.sqlite);
    db.sqlite.exec(
      `UPDATE work_records SET closed_by = updated_by
         WHERE closed_at IS NOT NULL AND closed_by IS NULL;
       CREATE TABLE IF NOT EXISTS work_record_versions (
         record_id TEXT NOT NULL REFERENCES work_records(id) ON DELETE CASCADE,
         n INTEGER NOT NULL, at INTEGER NOT NULL, author TEXT NOT NULL,
         session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
         state TEXT NOT NULL, text TEXT NOT NULL, data TEXT,
         PRIMARY KEY (record_id, n));
       CREATE INDEX IF NOT EXISTS work_record_versions_session
         ON work_record_versions (session_id);
       INSERT INTO work_record_versions (record_id, n, at, author, session_id, state, text, data)
         SELECT id, 1, updated_at, updated_by,
           CASE WHEN updated_by = 'agent' THEN session_id END, state, text, data
         FROM work_records
         WHERE id NOT IN (SELECT record_id FROM work_record_versions);`,
    );
  },
  // Checks say how they were confirmed from here on: the moment this store first ran such a
  // build. Sessions that started earlier get no hints and no check state (checks.ts). Data
  // only; no table changes.
  `INSERT OR IGNORE INTO settings (key, value, updated_at)
     VALUES ('checksSince', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
             CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));`,
  // The skills and slash commands each session used, read from its transcripts (extract.ts):
  // filled as transcripts are read again for PARSER_VERSION 4. A table of its own, so running
  // the step again changes nothing.
  `CREATE TABLE IF NOT EXISTS activity_skills (
     session_id TEXT NOT NULL, skill TEXT NOT NULL, via TEXT NOT NULL,
     uses INTEGER NOT NULL DEFAULT 0, first_at INTEGER, last_at INTEGER,
     PRIMARY KEY (session_id, skill, via));
   CREATE INDEX IF NOT EXISTS activity_skills_skill ON activity_skills (skill);`,
  // Each session's prompt cache as its transcript records it (src/core/cache.ts): LATER_COLUMNS,
  // added only where missing. Filled as transcripts are read on; nothing is read again for it.
  (db) => addLaterColumns(db.sqlite),
  // The helper's conversations and their messages (src/server/helper/): what the box shows. The
  // Claude session each one resumes is in its transcript; these rows go with it after
  // helperKeepDays.
  `CREATE TABLE IF NOT EXISTS helper_conversations (
     id TEXT PRIMARY KEY, claude_session_id TEXT, start TEXT NOT NULL, previous_id TEXT,
     carried TEXT, started_at INTEGER NOT NULL, last_owner_at INTEGER, active_at INTEGER NOT NULL,
     cost_usd REAL NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS helper_conversations_active ON helper_conversations (active_at);
   CREATE TABLE IF NOT EXISTS helper_messages (
     id TEXT PRIMARY KEY,
     conversation_id TEXT NOT NULL REFERENCES helper_conversations(id) ON DELETE CASCADE,
     role TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', state TEXT NOT NULL, page TEXT,
     parts TEXT, error TEXT, model TEXT, cost_usd REAL, input_tokens INTEGER,
     output_tokens INTEGER, first_word_ms INTEGER, created_at INTEGER NOT NULL,
     ended_at INTEGER);
   CREATE INDEX IF NOT EXISTS helper_messages_conversation
     ON helper_messages (conversation_id, created_at);
   CREATE INDEX IF NOT EXISTS helper_messages_created ON helper_messages (created_at);`,
  // The sessions' life cycle (src/core/lifecycle.ts): a hosted session's Keep awake switch, why
  // and when it last went to sleep, its archive, and its resume after a forced restart; a board
  // session's archive time and reason. LATER_COLUMNS, added only where missing; hosted_sessions
  // is only added to, never rebuilt (the session daemon keeps it open).
  (db) => addLaterColumns(db.sqlite),
  // The Inbox (src/core/inbox.ts): notifications, one row per key however often it is raised,
  // and the raises sessions and the API made lately, for their rate limit. The Inbox takes the
  // Unread page's place in the sidebar, so a stored sidebar order or hidden list says inbox there.
  `CREATE TABLE IF NOT EXISTS notifications (
     id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
     severity TEXT NOT NULL DEFAULT 'info', about_type TEXT, about_id TEXT,
     session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
     raised_by TEXT NOT NULL DEFAULT 'vitrine',
     from_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
     key TEXT, count INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
     latest_at INTEGER NOT NULL, read_at INTEGER, dismissed_at INTEGER);
   CREATE UNIQUE INDEX IF NOT EXISTS notifications_key ON notifications (key);
   CREATE INDEX IF NOT EXISTS notifications_latest ON notifications (latest_at);
   CREATE INDEX IF NOT EXISTS notifications_session ON notifications (session_id);
   CREATE TABLE IF NOT EXISTS notification_raises (source TEXT NOT NULL, at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS notification_raises_source ON notification_raises (source, at);
   UPDATE settings SET value = replace(value, '"unread"', '"inbox"')
     WHERE key IN ('sidebarOrder', 'sidebarHidden');`,
  // Self-compaction (src/core/compact-store.ts): the reminders the hooks sent a session, and each
  // compaction Claude asked for with `vitrine compact`, as the detached run carries it out.
  `CREATE TABLE IF NOT EXISTS compact_reminders (
     id TEXT PRIMARY KEY,
     session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     at INTEGER NOT NULL, tokens INTEGER NOT NULL, auto_window INTEGER NOT NULL,
     late INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS compact_reminders_session ON compact_reminders (session_id, at);
   CREATE TABLE IF NOT EXISTS compact_requests (
     id TEXT PRIMARY KEY,
     session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL,
     focus TEXT NOT NULL, continue_after INTEGER NOT NULL DEFAULT 0, handoff TEXT, item_id INTEGER,
     host TEXT NOT NULL, target TEXT, state TEXT NOT NULL, reason TEXT, pid INTEGER,
     tokens INTEGER, sent_at INTEGER, compacted_at INTEGER, updated_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS compact_requests_session
     ON compact_requests (session_id, created_at);`,
  // The usage history (src/core/history.ts): what each session and subagent spent per day, model
  // and rate, kept apart from the activity tables so it outlives the transcripts; its subagents;
  // the same added up per day, kept for good; and the heavy-use flags. Seeded from what the
  // activity tables hold (subagents together as '*', cache writes as five-minute ones, working
  // time in a row of no model), so a session whose transcript is gone keeps its usage when
  // PARSER_VERSION 5 reads the others again. INSERT OR IGNORE: running it again changes nothing.
  `CREATE TABLE IF NOT EXISTS usage_history (
     session_id TEXT NOT NULL, agent_id TEXT NOT NULL DEFAULT '', day TEXT NOT NULL,
     model TEXT NOT NULL, rate TEXT NOT NULL DEFAULT '', replies INTEGER NOT NULL DEFAULT 0,
     input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0,
     cache_read INTEGER NOT NULL DEFAULT 0, cache_write_5m INTEGER NOT NULL DEFAULT 0,
     cache_write_1h INTEGER NOT NULL DEFAULT 0, cache_rewrite INTEGER NOT NULL DEFAULT 0,
     web_search INTEGER NOT NULL DEFAULT 0, tool_calls INTEGER NOT NULL DEFAULT 0,
     work_ms INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (session_id, agent_id, day, model, rate));
   CREATE INDEX IF NOT EXISTS usage_history_day ON usage_history (day);
   CREATE TABLE IF NOT EXISTS usage_agents (
     session_id TEXT NOT NULL, agent_id TEXT NOT NULL, kind TEXT, label TEXT, call_id TEXT,
     started_at INTEGER, PRIMARY KEY (session_id, agent_id));
   CREATE TABLE IF NOT EXISTS usage_daily (
     day TEXT NOT NULL, project_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT '',
     model TEXT NOT NULL, rate TEXT NOT NULL DEFAULT '', sessions INTEGER NOT NULL DEFAULT 0,
     replies INTEGER NOT NULL DEFAULT 0, input INTEGER NOT NULL DEFAULT 0,
     output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0,
     cache_write_5m INTEGER NOT NULL DEFAULT 0, cache_write_1h INTEGER NOT NULL DEFAULT 0,
     cache_rewrite INTEGER NOT NULL DEFAULT 0, web_search INTEGER NOT NULL DEFAULT 0,
     tool_calls INTEGER NOT NULL DEFAULT 0, work_ms INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (day, project_id, kind, model, rate));
   CREATE TABLE IF NOT EXISTS usage_flags (
     session_id TEXT NOT NULL, agent_id TEXT NOT NULL DEFAULT '', step INTEGER NOT NULL,
     factor REAL NOT NULL, cost REAL NOT NULL, usual REAL NOT NULL, at INTEGER NOT NULL,
     checked_at INTEGER NOT NULL, PRIMARY KEY (session_id, agent_id));
   INSERT OR IGNORE INTO usage_history
     (session_id, agent_id, day, model, rate, replies, input, output, cache_read, cache_write_5m)
     SELECT session_id, CASE WHEN subagent = 1 THEN '*' ELSE '' END, day, model, '', replies,
       input, output, cache_read, cache_write
     FROM activity_usage;
   INSERT OR IGNORE INTO usage_history (session_id, agent_id, day, model, rate, work_ms)
     SELECT session_id, '', day, '', '', work_ms FROM activity_days WHERE work_ms > 0;
   INSERT OR IGNORE INTO usage_history (session_id, agent_id, day, model, rate, work_ms)
     SELECT session_id, '*', day, '', '', agent_ms - work_ms FROM activity_days
     WHERE agent_ms > work_ms;
   INSERT OR IGNORE INTO usage_daily
     (day, project_id, kind, model, rate, sessions, replies, input, output, cache_read,
      cache_write_5m, cache_write_1h, cache_rewrite, web_search, tool_calls, work_ms)
     SELECT h.day, coalesce(s.project_id, ''), CASE WHEN h.agent_id = '' THEN '' ELSE 'subagent' END,
       h.model, h.rate, count(DISTINCT h.session_id), sum(h.replies), sum(h.input), sum(h.output),
       sum(h.cache_read), sum(h.cache_write_5m), sum(h.cache_write_1h), sum(h.cache_rewrite),
       sum(h.web_search), sum(h.tool_calls), sum(h.work_ms)
     FROM usage_history h LEFT JOIN sessions s ON s.id = h.session_id
     GROUP BY 1, 2, 3, 4, 5;`,
  // Permission prompts accepted by themselves (src/core/auto-accept.ts): each automatic answer,
  // and the hosted sessions switched on. Kept apart from hosted_sessions, which the daemon reads.
  `CREATE TABLE IF NOT EXISTS auto_accepts (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL, hosted_id TEXT, at INTEGER NOT NULL,
     tool TEXT NOT NULL, target TEXT, rule TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS auto_accepts_session ON auto_accepts (session_id, at);
   CREATE TABLE IF NOT EXISTS auto_accept_switches (
     hosted_id TEXT PRIMARY KEY, since INTEGER NOT NULL);`,
  // Who switched a hosted session's "Accept prompts by itself" on or off, and from where
  // (src/core/auto-accept.ts): a page (which of its menus, which browser) or a request without one.
  `CREATE TABLE IF NOT EXISTS auto_accept_changes (
     id TEXT PRIMARY KEY, hosted_id TEXT NOT NULL, session_id TEXT, at INTEGER NOT NULL,
     turned_on INTEGER NOT NULL, who TEXT NOT NULL, via TEXT, client TEXT);
   CREATE INDEX IF NOT EXISTS auto_accept_changes_hosted ON auto_accept_changes (hosted_id, at);`,
  // Where the New session dialog's Ticket field searches for a project (src/core/ticket-sources.ts):
  // GitHub, Jira with a project key or a JQL filter; a project without a row, or a null, follows
  // the automatic default. A table of its own, so nothing else is rebuilt.
  `CREATE TABLE IF NOT EXISTS project_ticket_sources (
     project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
     github INTEGER, jira INTEGER, jira_site TEXT, jira_project TEXT, jira_jql TEXT,
     updated_at INTEGER NOT NULL);`,
  // Project sections (src/core/project-sections.ts, docs/project-sections.md): each project's
  // folder in the data folder, the sections a project defines (their instructions are Markdown
  // files in that folder), and each session's part in them. Tables of their own: nothing else is
  // rebuilt.
  `CREATE TABLE IF NOT EXISTS project_folders (
     project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
     folder TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE UNIQUE INDEX IF NOT EXISTS project_folders_folder ON project_folders (folder);
   CREATE TABLE IF NOT EXISTS project_sections (
     id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     title TEXT NOT NULL, file TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
     enabled INTEGER NOT NULL DEFAULT 1, expected TEXT NOT NULL DEFAULT 'always',
     summary_required INTEGER NOT NULL DEFAULT 0, summary_min INTEGER, summary_max INTEGER,
     item_required INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL, removed_at INTEGER);
   CREATE INDEX IF NOT EXISTS project_sections_project ON project_sections (project_id, position);
   CREATE TABLE IF NOT EXISTS session_sections (
     session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     section_id TEXT NOT NULL REFERENCES project_sections(id) ON DELETE CASCADE,
     told_at INTEGER, summary TEXT, na TEXT, steps TEXT, filled_by TEXT, filled_at INTEGER,
     updated_at INTEGER NOT NULL, PRIMARY KEY (session_id, section_id));
   CREATE INDEX IF NOT EXISTS session_sections_section ON session_sections (section_id);`,
  // Groups the owner makes inside a project on the Sessions list (src/core/session-groups.ts):
  // the groups, by the list's project key, with a parent for nesting later, and which group each
  // hosted session is in. Kept apart from hosted_sessions, which the daemon reads.
  `CREATE TABLE IF NOT EXISTS session_groups (
     id TEXT PRIMARY KEY, project_key TEXT NOT NULL,
     parent_id TEXT REFERENCES session_groups(id) ON DELETE CASCADE,
     name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS session_groups_project ON session_groups (project_key, position);
   CREATE TABLE IF NOT EXISTS session_group_members (
     hosted_id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES session_groups(id) ON DELETE CASCADE,
     added_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS session_group_members_group ON session_group_members (group_id);`,
  // A session's and a project's icon (src/core/icon-store.ts): JSON of who chose which icon and
  // colour, the session's own pick kept beside the owner's. Null: none chosen, the default shows.
  // LATER_COLUMNS, added only where missing (step 4's backfill writes projects with today's
  // schema, so an older store gains them before it).
  (db) => addLaterColumns(db.sqlite),
  // The name the owner gave a session with Rename (src/daemon/rename.ts), which no title of Claude
  // Code's replaces: sessions.given_title, from LATER_COLUMNS, added only where missing.
  (db) => addLaterColumns(db.sqlite),
  // The master agent (src/server/master/): its conversations and messages, the cards it proposed
  // and how each was decided, what it did to a session (shown in that session's Activity), the
  // messages it typed into sessions (matched by the prompt hook), the sessions it watches for a
  // reply, and one short digest per session. Tables of their own: nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS master_conversations (
     id TEXT PRIMARY KEY, claude_session_id TEXT, started_at INTEGER NOT NULL,
     last_owner_at INTEGER, active_at INTEGER NOT NULL, model TEXT,
     cost_usd REAL NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'open', seen_at INTEGER);
   CREATE INDEX IF NOT EXISTS master_conversations_active ON master_conversations (active_at);
   CREATE TABLE IF NOT EXISTS master_messages (
     id TEXT PRIMARY KEY,
     conversation_id TEXT NOT NULL REFERENCES master_conversations(id) ON DELETE CASCADE,
     role TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', state TEXT NOT NULL,
     started_by TEXT NOT NULL DEFAULT 'owner', parts TEXT, error TEXT, model TEXT, cost_usd REAL,
     input_tokens INTEGER, output_tokens INTEGER, first_word_ms INTEGER,
     created_at INTEGER NOT NULL, ended_at INTEGER);
   CREATE INDEX IF NOT EXISTS master_messages_conversation
     ON master_messages (conversation_id, created_at);
   CREATE INDEX IF NOT EXISTS master_messages_created ON master_messages (created_at);
   CREATE TABLE IF NOT EXISTS master_cards (
     id TEXT PRIMARY KEY,
     message_id TEXT NOT NULL REFERENCES master_messages(id) ON DELETE CASCADE,
     kind TEXT NOT NULL, target TEXT, payload TEXT NOT NULL, state TEXT NOT NULL,
     why TEXT, outcome TEXT, created_at INTEGER NOT NULL, decided_at INTEGER, decided_by TEXT);
   CREATE INDEX IF NOT EXISTS master_cards_message ON master_cards (message_id);
   CREATE INDEX IF NOT EXISTS master_cards_state ON master_cards (state);
   CREATE TABLE IF NOT EXISTS master_actions (
     id TEXT PRIMARY KEY, card_id TEXT, tool TEXT NOT NULL, hosted_id TEXT, session_id TEXT,
     title TEXT, text TEXT, why TEXT, approved_by TEXT NOT NULL, outcome TEXT NOT NULL,
     undo TEXT, undone_at INTEGER, at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS master_actions_hosted ON master_actions (hosted_id, at);
   CREATE INDEX IF NOT EXISTS master_actions_session ON master_actions (session_id, at);
   CREATE TABLE IF NOT EXISTS master_sends (
     action_id TEXT PRIMARY KEY, session_id TEXT, hosted_id TEXT NOT NULL,
     text_hash TEXT NOT NULL, created_at INTEGER NOT NULL, matched_at INTEGER);
   CREATE INDEX IF NOT EXISTS master_sends_hash ON master_sends (text_hash, created_at);
   CREATE TABLE IF NOT EXISTS master_watches (
     id TEXT PRIMARY KEY, hosted_id TEXT NOT NULL, title TEXT, action_id TEXT,
     message_id TEXT, since INTEGER NOT NULL, until INTEGER NOT NULL, state TEXT NOT NULL,
     busy_at INTEGER, asked_at INTEGER, ended_at INTEGER);
   CREATE INDEX IF NOT EXISTS master_watches_state ON master_watches (state);
   CREATE TABLE IF NOT EXISTS master_digests (
     key TEXT PRIMARY KEY, session_id TEXT, hosted_id TEXT, json TEXT NOT NULL,
     signature TEXT NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL);`,
  // The scheduler (src/core/schedule-store.ts, docs/scheduling.md): what is due when (a session's
  // wake-up now; reminders and routines later, through the same rows), each time an entry came due
  // and what happened, and the times the clock stopped (the Mac asleep, the server down). An
  // entry's action says what it does when due (wake a hosted session with a note, notify the
  // owner; later start a session or run a command), its payload the action's details.
  `CREATE TABLE IF NOT EXISTS schedules (
     id TEXT PRIMARY KEY, kind TEXT NOT NULL, action TEXT NOT NULL, payload TEXT,
     target_kind TEXT NOT NULL, target_id TEXT, session_id TEXT,
     rule_kind TEXT NOT NULL, rule TEXT NOT NULL, tz TEXT,
     follow_mac_tz INTEGER NOT NULL DEFAULT 0, next_at INTEGER, last_at INTEGER,
     state TEXT NOT NULL, why TEXT, missed TEXT NOT NULL, late_ms INTEGER NOT NULL, note TEXT,
     chain INTEGER NOT NULL DEFAULT 0, condition TEXT, machine TEXT NOT NULL DEFAULT '',
     created_by TEXT NOT NULL, created_by_ref TEXT, created_via TEXT NOT NULL,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     cancelled_at INTEGER, cancelled_by TEXT);
   CREATE INDEX IF NOT EXISTS schedules_due ON schedules (state, next_at);
   CREATE INDEX IF NOT EXISTS schedules_target ON schedules (target_kind, target_id);
   CREATE TABLE IF NOT EXISTS schedule_runs (
     id TEXT PRIMARY KEY,
     schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
     due_at INTEGER NOT NULL, fired_at INTEGER, outcome TEXT NOT NULL, why TEXT,
     attempt INTEGER NOT NULL DEFAULT 1, chain INTEGER NOT NULL DEFAULT 0,
     hosted_id TEXT, session_id TEXT, tokens INTEGER, cache TEXT,
     spend_base REAL, spend_end REAL, warned_at INTEGER, limited_at INTEGER,
     started_at INTEGER, ended_at INTEGER, snoozed_until INTEGER);
   CREATE INDEX IF NOT EXISTS schedule_runs_schedule ON schedule_runs (schedule_id, due_at);
   CREATE INDEX IF NOT EXISTS schedule_runs_hosted ON schedule_runs (hosted_id, fired_at);
   CREATE TABLE IF NOT EXISTS clock_gaps (
     id TEXT PRIMARY KEY, from_at INTEGER NOT NULL, to_at INTEGER NOT NULL, why TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS clock_gaps_to ON clock_gaps (to_at);`,
  // The master's memory (src/server/master/memory.ts, docs/master.md "Memory"): short texts the
  // master and the owner keep about the owner's preferences, facts, decisions, rules and notes,
  // each for the install, a project or a session, with where it came from, how often recall used
  // it and whether it is pinned; Edit keeps the earlier text as a version. Tables of their own:
  // nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS master_memories (
     id TEXT PRIMARY KEY, kind TEXT NOT NULL, scope TEXT NOT NULL, scope_id TEXT,
     scope_name TEXT, text TEXT NOT NULL, source TEXT NOT NULL, source_id TEXT,
     source_title TEXT, from_message_id TEXT, created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL, last_used_at INTEGER, uses INTEGER NOT NULL DEFAULT 0,
     pinned INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'kept');
   CREATE INDEX IF NOT EXISTS master_memories_scope ON master_memories (scope, scope_id);
   CREATE TABLE IF NOT EXISTS master_memory_versions (
     id TEXT PRIMARY KEY,
     memory_id TEXT NOT NULL REFERENCES master_memories(id) ON DELETE CASCADE,
     kind TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS master_memory_versions_memory
     ON master_memory_versions (memory_id, at);`,
  // Reminders and events (src/core/reminders.ts, docs/scheduling.md "Reminders and events"): what
  // the owner should do at a time (it lands in To do until done) and what happens at a time or
  // over a span (noted in the Inbox), each with its repeat, zone and links. Each occurrence fires
  // through a `schedules` entry (kind reminder or event, action notify); a table of its own,
  // nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS reminders (
     id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, notes TEXT,
     start_at INTEGER, end_at INTEGER, all_day INTEGER NOT NULL DEFAULT 0,
     start_day TEXT, end_day TEXT, repeat TEXT, tz TEXT, notify_before_ms INTEGER,
     link_session_id TEXT, link_hosted_id TEXT, link_project_id TEXT, link_ticket TEXT,
     link_todo_id TEXT, link_url TEXT, created_by TEXT NOT NULL, created_by_ref TEXT,
     created_via TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     deleted_at INTEGER);
   CREATE INDEX IF NOT EXISTS reminders_start ON reminders (start_at);
   CREATE INDEX IF NOT EXISTS reminders_made_by ON reminders (created_by_ref, created_at);`,
  // A call of a session that waits for the owner's answer to its question (the ask_owner tool,
  // `vitrine question --wait`; src/core/questions.ts): until when. An answer given meanwhile goes
  // back through that call and is not also sent as a prompt. A table of its own: nothing else is
  // rebuilt, and a record's versions do not record the wait.
  `CREATE TABLE IF NOT EXISTS question_waits (
     record_id TEXT PRIMARY KEY REFERENCES work_records(id) ON DELETE CASCADE,
     until INTEGER NOT NULL, started_at INTEGER NOT NULL);`,
  // Routines (src/core/routines.ts, docs/scheduling.md "Routines"): what Vitrine runs by itself at
  // its times or on Run now, a session started with a prompt (action start) or a command run in a
  // folder (action run), with its limits, state and who made it; and each run, with its outcome,
  // its session or its command's exit and output's end, its spend baselines and why it stopped.
  // Each time is a `schedules` entry (kind routine); tables of their own, nothing the daemon reads
  // changes.
  `CREATE TABLE IF NOT EXISTS routines (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, action TEXT NOT NULL, prompt TEXT, command TEXT,
     cwd TEXT NOT NULL, project_id TEXT, model TEXT,
     permission_mode TEXT NOT NULL DEFAULT 'default', session_mode TEXT NOT NULL DEFAULT 'fresh',
     continue_hosted_id TEXT, rule_kind TEXT NOT NULL, start_at INTEGER, repeat TEXT, tz TEXT,
     missed TEXT NOT NULL, max_work_minutes INTEGER, max_spend_usd REAL,
     max_runs_per_day INTEGER, timeout_minutes INTEGER, notify TEXT NOT NULL DEFAULT 'always',
     keep_runs INTEGER NOT NULL DEFAULT 10, state TEXT NOT NULL,
     failures INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_by_ref TEXT,
     created_via TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     accepted_at INTEGER, paused_at INTEGER, paused_why TEXT, deleted_at INTEGER);
   CREATE INDEX IF NOT EXISTS routines_made_by ON routines (created_by_ref, created_at);
   CREATE TABLE IF NOT EXISTS routine_runs (
     id TEXT PRIMARY KEY,
     routine_id TEXT NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
     schedule_id TEXT, trigger TEXT NOT NULL, due_at INTEGER NOT NULL, started_at INTEGER,
     ended_at INTEGER, outcome TEXT NOT NULL, why TEXT, attempt INTEGER NOT NULL DEFAULT 1,
     late INTEGER NOT NULL DEFAULT 0, hosted_id TEXT, session_id TEXT, exit_code INTEGER,
     output TEXT, spend_base REAL, spend_end REAL, busy_at INTEGER,
     work_ms INTEGER NOT NULL DEFAULT 0, counted_at INTEGER, waiting_since INTEGER,
     waiting_noted_at INTEGER, limited_at INTEGER);
   CREATE INDEX IF NOT EXISTS routine_runs_routine ON routine_runs (routine_id, due_at);
   CREATE INDEX IF NOT EXISTS routine_runs_hosted ON routine_runs (hosted_id);
   CREATE INDEX IF NOT EXISTS routine_runs_started ON routine_runs (started_at);`,
  // Improvements (src/core/suggestions.ts, docs/improvements.md): what a session suggests future
  // sessions be told (a change to an instructions file, a skill, a setting), with where it came
  // from and its state. A table of its own: nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS suggestions (
     id TEXT PRIMARY KEY, source TEXT NOT NULL DEFAULT 'session', session_id TEXT,
     hosted_id TEXT, project_id TEXT, cwd TEXT, branch TEXT, model TEXT,
     target TEXT NOT NULL, scope TEXT, text TEXT NOT NULL, what TEXT NOT NULL, why TEXT,
     origins TEXT, cmd TEXT, replaces TEXT, prompt_uuid TEXT, failure_uuid TEXT,
     suspicious TEXT, duplicate_of TEXT, state TEXT NOT NULL DEFAULT 'new', state_at INTEGER,
     state_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS suggestions_session ON suggestions (session_id, created_at);
   CREATE INDEX IF NOT EXISTS suggestions_state ON suggestions (state, created_at);`,
  // What the master posted on events (src/server/master/events.ts, docs/master.md "Acting on
  // events"): one row per entry, so a repeat folds into the last one of its session and kind and
  // the caps count them; kind `switch` keeps what Master acts was before the stop switch turned it
  // off. A table of its own: nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS master_events (
     id TEXT PRIMARY KEY, hosted_id TEXT NOT NULL, kind TEXT NOT NULL, signature TEXT NOT NULL,
     message_id TEXT, at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS master_events_at ON master_events (at);
   CREATE INDEX IF NOT EXISTS master_events_hosted ON master_events (hosted_id, kind, at);`,
  // The improvements' reviewer (src/core/suggestion-review.ts, docs/improvements.md "The
  // reviewer"): a suggestion's verdict with its reason, rule and topic, the drafted change, the
  // batch (the run that took it) and, in a group, the suggestion whose change carries it; each
  // reviewer run with what it spent and how it ended; the reviewer's own notes. Nullable columns
  // and tables of their own: nothing the daemon reads changes. Code, so that it can run again
  // over a suggestions table that already has the columns.
  addReviewer,
  // Calls to a model outside any conversation (src/core/model-calls.ts): the New routine form's
  // When box read by the small model, one row per call with what it cost and how it ended, so the
  // day's cap holds across restarts. A table of its own: nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS model_calls (
     id TEXT PRIMARY KEY, label TEXT NOT NULL, at INTEGER NOT NULL, model TEXT, cost_usd REAL,
     outcome TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS model_calls_label ON model_calls (label, at);`,
  // The owner's decision on a reviewer's proposed change (src/core/suggestion-decide.ts,
  // docs/improvements.md "Deciding"): when and by whom, the text approved (the draft or the
  // owner's edit, word for word) and a rejection's reason and quick choice. Nullable columns on
  // suggestions only: nothing the daemon reads changes. Code, so that it can run again over a
  // table that already has them.
  addDecision,
  // The vault's record (src/core/vault/uses.ts, docs/vault.md "The record"): every unlock, lock,
  // reveal, code and change, by whom (the page, a session, Vitrine), to which entry by id and
  // name, never a value. The entries themselves live only in the encrypted <data>/vault/vault.json.
  // A table of its own: nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS vault_uses (
     id TEXT PRIMARY KEY, at INTEGER NOT NULL, who TEXT NOT NULL, session_id TEXT, hosted_id TEXT,
     act TEXT NOT NULL, outcome TEXT NOT NULL DEFAULT 'ok', vault_id TEXT, entry_id TEXT,
     entry_name TEXT, detail TEXT);
   CREATE INDEX IF NOT EXISTS vault_uses_at ON vault_uses (at);
   CREATE INDEX IF NOT EXISTS vault_uses_entry ON vault_uses (entry_id, at);`,
  // Advanced mode (the advancedMode setting, docs/web.md): a new install starts in the simple
  // mode, while a store that already holds sessions or settings when this build first opens it
  // keeps the full app it had. checksSince is the store's own row, which every store gains from
  // an earlier step, so it does not count. Data only: a settings row, no table changes; INSERT OR
  // IGNORE keeps any choice already made.
  `INSERT OR IGNORE INTO settings (key, value, updated_at)
     SELECT 'advancedMode', 'true', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
     WHERE EXISTS (SELECT 1 FROM sessions) OR EXISTS (SELECT 1 FROM hosted_sessions)
        OR EXISTS (SELECT 1 FROM settings WHERE key <> 'checksSince');`,
  // Composio's apps (src/core/composio/apps.ts, docs/composio.md "Apps"): one row per account
  // Vitrine's Composio user connected, with its scope and mode; no secret (the account's tokens
  // stay at Composio, the key in connections.json). A table of its own: nothing the daemon reads
  // changes.
  `CREATE TABLE IF NOT EXISTS composio_apps (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL, toolkit TEXT NOT NULL, name TEXT,
     account_id TEXT, alias TEXT, label TEXT, state TEXT NOT NULL DEFAULT 'pending', problem TEXT,
     scope TEXT NOT NULL DEFAULT 'all', project_ids TEXT NOT NULL DEFAULT '[]',
     mode TEXT NOT NULL DEFAULT 'read', link_expires_at INTEGER, connected_at INTEGER,
     revoked_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS composio_apps_user ON composio_apps (user_id, created_at);
   CREATE INDEX IF NOT EXISTS composio_apps_account ON composio_apps (account_id);`,
  // Paired devices (src/core/devices.ts, docs/architecture.md "How a request is checked"): the
  // gate's check 7 looks a remote request's cookie up here by its hash; the token itself is never
  // stored. device_actions records each write a device made through the gate. Nothing pairs a
  // device yet (remote access cannot be turned on), so both stay empty. Tables of their own:
  // nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS devices (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, login TEXT NOT NULL, token_hash TEXT NOT NULL,
     paired_at INTEGER NOT NULL, last_seen_at INTEGER, revoked_at INTEGER);
   CREATE UNIQUE INDEX IF NOT EXISTS devices_token ON devices (token_hash);
   CREATE TABLE IF NOT EXISTS device_actions (
     id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices (id), at INTEGER NOT NULL, method TEXT NOT NULL,
     path TEXT NOT NULL, session_id TEXT, status INTEGER);
   CREATE INDEX IF NOT EXISTS device_actions_device ON device_actions (device_id, at);`,
  // Composio's relay (src/core/composio/scopes.ts and relay.ts, docs/composio.md "The relay"):
  // one Composio session per scope that has apps (global, or a project with apps of its own), and
  // the record of every tool call a session made through Vitrine, never its arguments or result.
  // Tables of their own: nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS composio_sessions (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL, scope TEXT NOT NULL, session_id TEXT NOT NULL,
     mcp_path TEXT NOT NULL, config_hash TEXT NOT NULL, config_version TEXT,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE UNIQUE INDEX IF NOT EXISTS composio_sessions_scope ON composio_sessions (user_id, scope);
   CREATE TABLE IF NOT EXISTS composio_calls (
     id TEXT PRIMARY KEY, at INTEGER NOT NULL, session_id TEXT, hosted_id TEXT, project_id TEXT,
     scope TEXT, toolkit TEXT, tool TEXT NOT NULL, outcome TEXT NOT NULL, ms INTEGER,
     args_bytes INTEGER, result_bytes INTEGER);
   CREATE INDEX IF NOT EXISTS composio_calls_at ON composio_calls (at);
   CREATE INDEX IF NOT EXISTS composio_calls_hosted ON composio_calls (hosted_id, at);`,
  // Applied improvements (src/core/improve-apply.ts, docs/improvements.md "Applying"): one row per
  // change written to its file or section, with the hashes before and after, the backup's place,
  // the text added and the lines it replaced (for Undo), and when it was undone. A table of its
  // own: nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS improve_applies (
     id TEXT PRIMARY KEY, batch TEXT NOT NULL, suggestion_id TEXT NOT NULL, run_id TEXT,
     kind TEXT NOT NULL, target TEXT NOT NULL, path TEXT, project_id TEXT, section_id TEXT,
     before_hash TEXT NOT NULL, after_hash TEXT NOT NULL, backup TEXT, added TEXT NOT NULL,
     removed TEXT, agreed INTEGER NOT NULL DEFAULT 0, applied_at INTEGER NOT NULL,
     undone_at INTEGER, undone_how TEXT);
   CREATE INDEX IF NOT EXISTS improve_applies_suggestion ON improve_applies (suggestion_id, applied_at);
   CREATE INDEX IF NOT EXISTS improve_applies_batch ON improve_applies (batch);`,
  // Removed for good (src/core/removal.ts, docs/data-and-sync.md "Removed for good"): the ids of
  // the sessions removed, only the id and when, so the next sync does not bring one back from its
  // transcript, and the work items removed, by their identity at their source, so a mention does
  // not make one again. Tables of their own: nothing the daemon reads changes.
  REMOVED_TABLES,
  // Where a removed session's kept usage counts (src/core/removal.ts; docs/data-and-sync.md): its
  // project, main work item and start, on its record. Columns added once, so a second run changes
  // nothing; nothing the daemon reads changes.
  (db) => addRemovedColumns(db.sqlite),
  // The start options a hosted session was made with (src/shared/start-options.ts): a small JSON
  // record, null when it has none, applied again at each start of its terminal. A nullable column
  // added when missing (also in LATER_COLUMNS, for older stores); a daemon from before it neither
  // reads nor writes it, so rows it makes stay null.
  (db) => addLaterColumns(db.sqlite),
  // Saved prompts (src/core/saved-prompts.ts; docs/chat.md, "Prepared and saved prompts"): the
  // owner's own prompts to put into any session's chat box, offered Everywhere (`global`) or in
  // one project's sessions (its id). A table of its own, every column defaulted or nullable;
  // nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS saved_prompts (
     id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '',
     scope TEXT NOT NULL DEFAULT 'global', created_at INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0, used_at INTEGER);
   CREATE INDEX IF NOT EXISTS saved_prompts_scope ON saved_prompts (scope);`,
  // Threads (src/core/session-links.ts; docs/sessions.md, "Threads"): which session a branch was
  // copied from, and which transcripts' heads were read for it, so each is read once. Tables of
  // their own; nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS session_links (
     session_id TEXT PRIMARY KEY, parent_id TEXT NOT NULL, root_id TEXT NOT NULL, at_uuid TEXT,
     kind TEXT NOT NULL DEFAULT 'branch', learned TEXT NOT NULL DEFAULT 'transcript',
     made_by TEXT, made_by_ref TEXT, created_at INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS session_links_parent ON session_links (parent_id);
   CREATE INDEX IF NOT EXISTS session_links_root ON session_links (root_id);
   CREATE TABLE IF NOT EXISTS lineage_reads (
     session_id TEXT PRIMARY KEY, read_at INTEGER NOT NULL DEFAULT 0);`,
  // What was sent to a hosted session by command, and who sent it (src/core/session-sends.ts;
  // docs/sessions.md, "Sent by command"): the target, the command, the caller its environment
  // named, a prompt's hash and the transcript's item it was found as, the names of keys. A table of
  // its own; nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS session_sends (
     id TEXT PRIMARY KEY, hosted_id TEXT NOT NULL DEFAULT '', session_id TEXT,
     via TEXT NOT NULL DEFAULT 'prompt', sender TEXT NOT NULL DEFAULT 'session',
     from_session_id TEXT, from_hosted_id TEXT, from_title TEXT, text_hash TEXT, keys TEXT,
     item_id TEXT, created_at INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS session_sends_hosted ON session_sends (hosted_id, created_at);
   CREATE INDEX IF NOT EXISTS session_sends_session ON session_sends (session_id, created_at);`,
  // Ask (src/core/asks.ts; docs/sessions.md, "Ask"): the questions put to a session without waking
  // it, the newest 20 of each, with the answer, its cost and its tokens; a running one names the
  // process that runs it. A table of its own; nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS session_asks (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL DEFAULT '', question TEXT NOT NULL DEFAULT '',
     state TEXT NOT NULL DEFAULT 'running', answer TEXT, error TEXT, model TEXT, cost_usd REAL,
     input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER,
     cache_write_tokens INTEGER, cache_read INTEGER, runner_pid INTEGER,
     created_at INTEGER NOT NULL DEFAULT 0, ended_at INTEGER);
   CREATE INDEX IF NOT EXISTS session_asks_session ON session_asks (session_id, created_at);
   CREATE INDEX IF NOT EXISTS session_asks_state ON session_asks (state);`,
  // What follows the owner from one device to the next (docs/remote.md, "What follows you"): when
  // each hosted session was last looked at (src/core/read-marks.ts), the owner's own moments (`home`,
  // the home pane last left; `since`, when marks began, now: nothing older is news), and what is
  // written in a session's chat and not sent (src/core/kept-drafts.ts). Tables of their own; nothing
  // the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS read_marks (
     hosted_id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE IF NOT EXISTS owner_marks (
     name TEXT PRIMARY KEY, at INTEGER NOT NULL DEFAULT 0);
   INSERT OR IGNORE INTO owner_marks (name, at)
     VALUES ('since', CAST(strftime('%s', 'now') AS INTEGER) * 1000);
   CREATE TABLE IF NOT EXISTS chat_drafts (
     hosted_id TEXT PRIMARY KEY, text TEXT NOT NULL DEFAULT '', caret INTEGER NOT NULL DEFAULT 0,
     files TEXT NOT NULL DEFAULT '[]', prepared TEXT NOT NULL DEFAULT '[]',
     page TEXT NOT NULL DEFAULT '', text_at INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER NOT NULL DEFAULT 0);`,
  // The Master page's draft is kept with the sessions' (src/core/kept-drafts.ts, MASTER_DRAFT): the
  // sessions picked with @ in it. Nothing the daemon reads changes.
  (db) => addDraftPicks(db.sqlite),
  // What a routine's runs start with beyond its permissions and model (src/core/routines.ts): a
  // small JSON record, { effort?, conditions?, worktree? }, null when it sets none; keys a build
  // does not know are kept. One nullable column on routines, added when missing; nothing the
  // daemon reads changes.
  (db) => addRoutineOptions(db.sqlite),
  // Linked computers (src/core/computers.ts; docs/computers.md): one row for each computer this one
  // was linked with, by the id it gave, and the id this computer had then (`self_id`: a store
  // restored on another one links nothing). Of the key it calls with only the SHA-256; the key this
  // computer calls it with is in `links.json`, never here. computer_actions records what crossed the
  // link, both ways. Tables of their own; nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS computers (
     id TEXT PRIMARY KEY, self_id TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '',
     kind TEXT NOT NULL DEFAULT 'own', url TEXT, key_hash TEXT,
     level TEXT NOT NULL DEFAULT 'look', paired_at INTEGER NOT NULL DEFAULT 0,
     last_seen_at INTEGER, revoked_at INTEGER);
   CREATE TABLE IF NOT EXISTS computer_actions (
     id TEXT PRIMARY KEY, computer_id TEXT NOT NULL REFERENCES computers (id),
     at INTEGER NOT NULL DEFAULT 0, direction TEXT NOT NULL DEFAULT 'in',
     method TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '', session_id TEXT,
     status INTEGER);
   CREATE INDEX IF NOT EXISTS computer_actions_computer ON computer_actions (computer_id, at);`,
  // System notifications (the systemNotifications setting) takes over what the owner had chosen as
  // sessionNotifications, once: that row then says whether the session daemon may notify, which the
  // server writes (src/server/desktop-lease.ts). Data only: a settings row, no table changes, and
  // the daemon goes on reading the row it always read.
  `INSERT OR IGNORE INTO settings (key, value, updated_at)
     SELECT 'systemNotifications', value, updated_at FROM settings
     WHERE key = 'sessionNotifications';`,
  // A linked computer's keys beside the one in use (src/core/computer-keys.ts), each as its SHA-256:
  // one given and not used yet (`replaced_at` null), and those another one replaced, known again
  // when somebody uses a copy. A table of its own; nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS computer_keys (
     hash TEXT PRIMARY KEY, computer_id TEXT NOT NULL REFERENCES computers (id),
     replaced_at INTEGER);
   CREATE INDEX IF NOT EXISTS computer_keys_computer ON computer_keys (computer_id);`,
  // The person's arrangements on every linked computer (src/core/shared-rows.ts): a copy of each
  // with the clock it was written at (`at`, `n`, `by`), a tombstone for one that is gone, its place
  // in this store (`seq`), and `waits` for one that names a project this computer does not have.
  // shared_seen: how far each linked computer and this one have each other's rows. Tables of their
  // own; nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS shared_rows (
     kind TEXT NOT NULL, key TEXT NOT NULL, value TEXT, gone INTEGER NOT NULL DEFAULT 0,
     waits INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0,
     n INTEGER NOT NULL DEFAULT 0, "by" TEXT NOT NULL DEFAULT '',
     seq INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (kind, key));
   CREATE INDEX IF NOT EXISTS shared_rows_seq ON shared_rows (seq);
   CREATE TABLE IF NOT EXISTS shared_seen (
     computer_id TEXT PRIMARY KEY REFERENCES computers (id), got INTEGER NOT NULL DEFAULT 0,
     sent INTEGER NOT NULL DEFAULT 0, level TEXT NOT NULL DEFAULT 'look');`,
  // Moves of a session between two linked computers (src/core/moves.ts), one row on each: how far
  // it is, written before each step is done, and on the computer it left the way to it (`post`).
  // A table of its own; a daemon from before it lets a session wake that is on its way.
  `CREATE TABLE IF NOT EXISTS moves (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL, computer_id TEXT NOT NULL,
     computer_name TEXT NOT NULL DEFAULT '', direction TEXT NOT NULL DEFAULT 'out',
     count INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT 'going',
     step INTEGER NOT NULL DEFAULT 1, there TEXT, why TEXT,
     started_at INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0,
     asked TEXT NOT NULL DEFAULT '{}', pack TEXT, arrival TEXT,
     sent_bytes INTEGER NOT NULL DEFAULT 0, all_bytes INTEGER NOT NULL DEFAULT 0,
     post TEXT, kept TEXT, owed INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS moves_session ON moves (session_id);`,
  // What sessions ask the desktop app to do on this computer (src/core/system-requests.ts;
  // docs/desktop.md, "What a session may ask for"): each request with who decided it and what came
  // of it, the owner's allow list, and where each session started, on which that list's rules hang
  // (src/core/session-starts.ts). Tables of their own; nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS session_starts (
     session_id TEXT PRIMARY KEY, folder TEXT NOT NULL DEFAULT '', root TEXT NOT NULL DEFAULT '');
   CREATE TABLE IF NOT EXISTS system_requests (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL DEFAULT '', project_id TEXT,
     root TEXT NOT NULL DEFAULT '',
     action TEXT NOT NULL DEFAULT '', place TEXT, target TEXT NOT NULL DEFAULT '',
     folder TEXT NOT NULL DEFAULT '', fixed TEXT NOT NULL DEFAULT '', why TEXT NOT NULL DEFAULT '',
     state TEXT NOT NULL DEFAULT 'waiting', ready INTEGER NOT NULL DEFAULT 0, decided_by TEXT,
     reach TEXT, rule_id TEXT, outcome TEXT, say TEXT, created_at INTEGER NOT NULL DEFAULT 0,
     decided_at INTEGER, claimed_at INTEGER, ended_at INTEGER);
   CREATE INDEX IF NOT EXISTS system_requests_state ON system_requests (state);
   CREATE INDEX IF NOT EXISTS system_requests_session ON system_requests (session_id, created_at);
   CREATE TABLE IF NOT EXISTS system_rules (
     id TEXT PRIMARY KEY, action TEXT NOT NULL DEFAULT '', fixed TEXT NOT NULL DEFAULT '',
     session_id TEXT, project_id TEXT, root TEXT NOT NULL DEFAULT '',
     uses INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0, used_at INTEGER);`,
  // The owner's saved actions (src/core/saved-actions.ts; docs/desktop.md, "Saved actions"). A table
  // of its own; nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS system_actions (
     id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'command',
     about TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', args TEXT NOT NULL DEFAULT '[]',
     sessions INTEGER NOT NULL DEFAULT 0, while_away INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0,
     ran_at INTEGER, outcome TEXT, say TEXT);`,
  // Long-living sessions (src/core/long/; docs/long-living.md): a session's lasting memory, the
  // texts of its charter and its handoffs in versions, and its lessons with theirs. Children hang on
  // the memory's own id, so /clear re-points one row. `routine_id`, `state`, `stopped_why`,
  // `stopped_at`, `options`, `looked_at`, `scope`, `project_id`, `came` and `came_at` are there for
  // what is still to be built and nothing writes them yet. Tables of their own; nothing the daemon
  // reads changes.
  `CREATE TABLE IF NOT EXISTS long_memories (
     id TEXT PRIMARY KEY, session_id TEXT, hosted_id TEXT, routine_id TEXT,
     mode TEXT NOT NULL DEFAULT 'long', mode_at INTEGER NOT NULL DEFAULT 0,
     state TEXT, stopped_why TEXT, stopped_at INTEGER, options TEXT NOT NULL DEFAULT '{}',
     looked_at INTEGER, created_at INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS long_memories_session ON long_memories (session_id);
   CREATE INDEX IF NOT EXISTS long_memories_hosted ON long_memories (hosted_id);
   CREATE TABLE IF NOT EXISTS long_texts (
     id TEXT PRIMARY KEY, memory_id TEXT NOT NULL, part TEXT NOT NULL DEFAULT 'purpose',
     n INTEGER NOT NULL DEFAULT 1, text TEXT NOT NULL DEFAULT '', by TEXT NOT NULL DEFAULT 'owner',
     state TEXT NOT NULL DEFAULT 'kept', source TEXT, said_at INTEGER,
     at INTEGER NOT NULL DEFAULT 0, decided_at INTEGER);
   CREATE INDEX IF NOT EXISTS long_texts_memory ON long_texts (memory_id, part, n);
   CREATE TABLE IF NOT EXISTS long_lessons (
     id TEXT PRIMARY KEY, memory_id TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1,
     scope TEXT NOT NULL DEFAULT 'session', project_id TEXT, state TEXT NOT NULL DEFAULT 'kept',
     rule TEXT NOT NULL DEFAULT '', happened TEXT NOT NULL DEFAULT '', moment TEXT,
     proof TEXT NOT NULL DEFAULT '[]', count INTEGER NOT NULL DEFAULT 1,
     pinned INTEGER NOT NULL DEFAULT 0, by TEXT NOT NULL DEFAULT 'session', why TEXT,
     merged_into TEXT, came INTEGER NOT NULL DEFAULT 0, came_at INTEGER, seen_at INTEGER,
     created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS long_lessons_memory ON long_lessons (memory_id, n);
   CREATE TABLE IF NOT EXISTS long_lesson_versions (
     id TEXT PRIMARY KEY, lesson_id TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1,
     change TEXT NOT NULL DEFAULT 'added', rule TEXT NOT NULL DEFAULT '',
     happened TEXT NOT NULL DEFAULT '', moment TEXT, count INTEGER NOT NULL DEFAULT 1,
     by TEXT NOT NULL DEFAULT 'session', why TEXT, at INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS long_lesson_versions_lesson ON long_lesson_versions (lesson_id, n);`,
  // What a routine's run keeps beside its columns (src/core/routines.ts, RunData; docs/scheduling.md,
  // "A check first"): what its check did, what its session said came of it, how it failed. One
  // nullable column on routine_runs, added when missing; nothing the daemon reads changes.
  (db) => addRunData(db.sqlite),
  // Long-living sessions going on by themselves (src/core/long/queue.ts, keep-store.ts;
  // docs/long-living.md): what each has left to do, in its order, and what happened to it (a turn's
  // end, a nudge, a stop). Both hang on the memory's own id. Tables of their own; nothing the daemon
  // reads changes.
  `CREATE TABLE IF NOT EXISTS long_queue (
     id TEXT PRIMARY KEY, memory_id TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1,
     place INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL DEFAULT '',
     state TEXT NOT NULL DEFAULT 'open', by TEXT NOT NULL DEFAULT 'session', waits TEXT,
     until_at INTEGER, proof TEXT, why TEXT, created_at INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER NOT NULL DEFAULT 0, started_at INTEGER, closed_at INTEGER);
   CREATE INDEX IF NOT EXISTS long_queue_memory ON long_queue (memory_id, state, place);
   CREATE TABLE IF NOT EXISTS long_events (
     id TEXT PRIMARY KEY, memory_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '',
     at INTEGER NOT NULL DEFAULT 0, item TEXT, why TEXT, data TEXT NOT NULL DEFAULT '{}');
   CREATE INDEX IF NOT EXISTS long_events_memory ON long_events (memory_id, kind, at);`,
  // Long-living sessions looking back (src/core/long/facts.ts, score.ts; docs/long-living.md): the short
  // number of what was recorded (e5), and one row for each finished day, so that the score outlives the
  // transcripts. Nothing the daemon reads changes.
  ({ sqlite }) => addLongDays(sqlite),
  // Teams (src/core/teams.ts; docs/teams.md): a named group of hosted sessions with one lead, and
  // who is or was in it. The index on hosted_id where left_at is null holds "one team at a time" for
  // two processes too, the one on team_id "one lead". Tables of their own; nothing the daemon reads
  // changes.
  `CREATE TABLE IF NOT EXISTS teams (
     id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', goal TEXT, icon TEXT,
     made_by TEXT NOT NULL DEFAULT 'owner', made_by_hosted_id TEXT, max_running INTEGER,
     budget_usd REAL, paused_at INTEGER, paused_by TEXT, paused_why TEXT, dissolved_at INTEGER,
     dissolved_by TEXT, position INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE IF NOT EXISTS team_members (
     id TEXT PRIMARY KEY, team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
     hosted_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
     added_by TEXT NOT NULL DEFAULT 'owner', task TEXT, task_at INTEGER, word TEXT,
     word_text TEXT, word_at INTEGER, joined_at INTEGER NOT NULL DEFAULT 0, left_at INTEGER,
     left_why TEXT);
   CREATE UNIQUE INDEX IF NOT EXISTS team_members_one ON team_members (hosted_id)
     WHERE left_at IS NULL;
   CREATE UNIQUE INDEX IF NOT EXISTS team_members_lead ON team_members (team_id)
     WHERE role = 'lead' AND left_at IS NULL;
   CREATE INDEX IF NOT EXISTS team_members_team ON team_members (team_id, joined_at);`,
  // What a team's sessions and its owner write to one another (src/core/team-messages.ts;
  // docs/teams.md): one row for each session it goes to. `state` says how far it is, `text_hash` is
  // of the prompt it was typed as, which the prompt hook knows it by. One press never reaches a
  // session twice: the index on send_id.
  `CREATE TABLE IF NOT EXISTS team_messages (
     id TEXT PRIMARY KEY, team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
     batch TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'message',
     from_by TEXT NOT NULL DEFAULT 'session', from_hosted_id TEXT, from_title TEXT,
     to_hosted_id TEXT NOT NULL DEFAULT '', to_title TEXT, text TEXT NOT NULL DEFAULT '',
     text_hash TEXT, wake INTEGER NOT NULL DEFAULT 0, quiet INTEGER NOT NULL DEFAULT 0,
     send_id TEXT, state TEXT NOT NULL DEFAULT 'waits', why TEXT,
     created_at INTEGER NOT NULL DEFAULT 0, state_at INTEGER NOT NULL DEFAULT 0,
     typed_at INTEGER, matched_at INTEGER);
   CREATE UNIQUE INDEX IF NOT EXISTS team_messages_once ON team_messages (send_id, to_hosted_id)
     WHERE send_id IS NOT NULL;
   CREATE INDEX IF NOT EXISTS team_messages_team ON team_messages (team_id, created_at);
   CREATE INDEX IF NOT EXISTS team_messages_to ON team_messages (to_hosted_id, state);`,
  // That Vitrine ran a session through the Agent SDK (src/core/sdk-mark.ts; docs/sessions.md,
  // "What Resume lists"): a nullable column on sessions, added when missing, set for those it has a record of
  // now. Nothing the daemon reads changes.
  ({ sqlite }) => addSdkMark(sqlite),
  // Where each session and each region stands on the map (src/core/map/places.ts; docs/map.md). A
  // region's row has its corner and its size in cells, a session's its region and its cell.
  // `hosted_id` is that of a session of this computer; a linked computer's has none here.
  `CREATE TABLE IF NOT EXISTS map_places (
     key TEXT PRIMARY KEY, hosted_id TEXT, region TEXT,
     x INTEGER NOT NULL DEFAULT 0, y INTEGER NOT NULL DEFAULT 0,
     cols INTEGER NOT NULL DEFAULT 0, rows INTEGER NOT NULL DEFAULT 0,
     placed_by TEXT NOT NULL DEFAULT 'auto', updated_at INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS map_places_hosted ON map_places (hosted_id);`,
  // The owner's comments on a session's changes (src/core/reviews.ts; docs/reviews.md): a review
  // and its comments. `snapshots` names, per repository, the git tree of what was looked at, kept
  // in the data folder (reviews/). The index where a review is a draft holds "one at a time" for
  // two presses too. Tables of their own; nothing the daemon reads changes.
  `CREATE TABLE IF NOT EXISTS reviews (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL DEFAULT '',
     state TEXT NOT NULL DEFAULT 'draft', why TEXT, snapshots TEXT NOT NULL DEFAULT '[]',
     created_at INTEGER NOT NULL DEFAULT 0, state_at INTEGER NOT NULL DEFAULT 0,
     sent_at INTEGER);
   CREATE UNIQUE INDEX IF NOT EXISTS reviews_draft ON reviews (session_id) WHERE state = 'draft';
   CREATE INDEX IF NOT EXISTS reviews_session ON reviews (session_id, sent_at);
   CREATE TABLE IF NOT EXISTS review_comments (
     id TEXT PRIMARY KEY, review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
     repository TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '',
     place TEXT NOT NULL DEFAULT 'committed', sha TEXT, side TEXT NOT NULL DEFAULT 'new',
     from_line INTEGER, to_line INTEGER, lines TEXT NOT NULL DEFAULT '', blob TEXT,
     text TEXT NOT NULL DEFAULT '',
     created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS review_comments_review ON review_comments (review_id, created_at);`,
  // The board of a project's tickets (src/core/tickets/; docs/tickets-board.md): each ticket as its
  // tracker last answered, how each source's last reading went, and the ticket a session was
  // started for, kept until its Claude session is known.
  `CREATE TABLE IF NOT EXISTS board_tickets (
     project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
     source TEXT NOT NULL, ref TEXT NOT NULL, key TEXT NOT NULL, title TEXT, url TEXT, kind TEXT,
     state TEXT, state_category TEXT, labels TEXT, place INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER, closed_at INTEGER, read_at INTEGER NOT NULL DEFAULT 0, gone_at INTEGER,
     PRIMARY KEY (project_id, source, ref));
   CREATE INDEX IF NOT EXISTS board_tickets_ref ON board_tickets (ref);
   CREATE TABLE IF NOT EXISTS board_reads (
     project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
     source TEXT NOT NULL, scope TEXT, read_at INTEGER, tried_at INTEGER NOT NULL DEFAULT 0,
     problem TEXT, total INTEGER, cut INTEGER NOT NULL DEFAULT 0, statuses TEXT,
     PRIMARY KEY (project_id, source));
   CREATE TABLE IF NOT EXISTS start_tickets (
     hosted_id TEXT PRIMARY KEY, key TEXT NOT NULL, title TEXT, url TEXT,
     created_at INTEGER NOT NULL DEFAULT 0, given_at INTEGER);`,
  // What a session was refused, and what it cannot go on without (src/core/blocked.ts;
  // docs/blocked.md): each refusal, the blockers, one for the same thing however often it is hit, and
  // how far each session's transcript was read for them. Tables of their own; nothing the daemon
  // reads changes.
  `CREATE TABLE IF NOT EXISTS blockers (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL DEFAULT '', hosted_id TEXT,
     what TEXT NOT NULL DEFAULT '', why TEXT, needs TEXT NOT NULL DEFAULT 'owner', step TEXT,
     say TEXT, command TEXT, setting TEXT, made_by TEXT NOT NULL DEFAULT 'session',
     refused_by TEXT, guard TEXT, action TEXT, refused TEXT,
     refused_whole INTEGER NOT NULL DEFAULT 0, count INTEGER NOT NULL DEFAULT 1,
     created_at INTEGER NOT NULL DEFAULT 0, last_at INTEGER NOT NULL DEFAULT 0,
     cleared_at INTEGER, cleared_by TEXT, answer TEXT);
   CREATE INDEX IF NOT EXISTS blockers_session ON blockers (session_id, cleared_at);
   CREATE INDEX IF NOT EXISTS blockers_open ON blockers (cleared_at, last_at);
   CREATE TABLE IF NOT EXISTS blocked_events (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL DEFAULT '', hosted_id TEXT,
     at INTEGER NOT NULL DEFAULT 0, tool TEXT NOT NULL DEFAULT '', target TEXT,
     whole INTEGER NOT NULL DEFAULT 0, action TEXT, call_id TEXT,
     refused_by TEXT NOT NULL DEFAULT 'vitrine', guard TEXT, reason TEXT, lifted_at INTEGER,
     blocker_id TEXT);
   CREATE INDEX IF NOT EXISTS blocked_events_session ON blocked_events (session_id, at);
   CREATE INDEX IF NOT EXISTS blocked_events_at ON blocked_events (at);
   CREATE UNIQUE INDEX IF NOT EXISTS blocked_events_call ON blocked_events (session_id, call_id)
     WHERE call_id IS NOT NULL;
   CREATE TABLE IF NOT EXISTS blocked_reads (
     session_id TEXT PRIMARY KEY, path TEXT NOT NULL DEFAULT '',
     read_to INTEGER NOT NULL DEFAULT 0);`,
  // Where the owner wrote from (src/core/sent-from.ts; docs/sent-from.md), as small JSON: on what was
  // sent to a session, and on the answer to a blocker. Two nullable columns, added when missing;
  // null on everything from before, which is shown as nothing. Nothing the daemon reads changes.
  (db) => addSentFrom(db.sqlite),
  // GitHub Projects and GitLab on the tickets board (src/core/providers/github-project.ts,
  // gitlab-issues.ts; docs/tickets-board.md): which Project a project shows and whether GitLab is
  // read, a ticket's Status there and why it is gone, and what the last reading found of the Project.
  ({ sqlite }) => addProjectBoard(sqlite),
];

/** session_sends.sent_from and blockers.answer_from, added when missing. */
function addSentFrom(sqlite: Database): void {
  const has = (table: string, column: string) =>
    (sqlite.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).some(
      (c) => c.name === column,
    );
  if (!has('session_sends', 'sent_from'))
    sqlite.exec('ALTER TABLE session_sends ADD COLUMN sent_from TEXT');
  if (!has('blockers', 'answer_from'))
    sqlite.exec('ALTER TABLE blockers ADD COLUMN answer_from TEXT');
}

/** The columns of a GitHub Project's board and of GitLab as a source, each added when missing. */
function addProjectBoard(sqlite: Database): void {
  for (const [table, column, type] of [
    ['project_ticket_sources', 'github_project', 'TEXT'],
    ['project_ticket_sources', 'gitlab', 'INTEGER'],
    ['board_tickets', 'status', 'TEXT'],
    ['board_tickets', 'gone_why', 'TEXT'],
    ['board_reads', 'board', 'TEXT'],
  ] as const) {
    const have = sqlite.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!have.some((c) => c.name === column))
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

/** sessions.sdk_at, added when missing, and set for the sessions that run through the Agent SDK. */
function addSdkMark(sqlite: Database): void {
  const columns = sqlite.query('PRAGMA table_info(sessions)').all() as { name: string }[];
  if (!columns.some((c) => c.name === 'sdk_at'))
    sqlite.exec('ALTER TABLE sessions ADD COLUMN sdk_at INTEGER');
  sqlite.exec(`UPDATE sessions SET sdk_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
     WHERE sdk_at IS NULL AND id IN (SELECT claude_session_id FROM hosted_sessions
       WHERE backing = 'chat' AND claude_session_id IS NOT NULL)`);
}

/** The days of a long-living session, and the number of its events, added when missing. */
function addLongDays(sqlite: Database): void {
  const columns = sqlite.query('PRAGMA table_info(long_events)').all() as { name: string }[];
  if (!columns.some((c) => c.name === 'n'))
    sqlite.exec('ALTER TABLE long_events ADD COLUMN n INTEGER');
  sqlite.exec(`CREATE TABLE IF NOT EXISTS long_days (
     memory_id TEXT NOT NULL, day TEXT NOT NULL,
     work_ms INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0,
     corrections INTEGER NOT NULL DEFAULT 0, passed_wrong INTEGER NOT NULL DEFAULT 0,
     idle_ms INTEGER NOT NULL DEFAULT 0, again INTEGER NOT NULL DEFAULT 0,
     merged INTEGER NOT NULL DEFAULT 0, steps INTEGER NOT NULL DEFAULT 0,
     calls INTEGER NOT NULL DEFAULT 0, wasted INTEGER NOT NULL DEFAULT 0,
     helpers INTEGER NOT NULL DEFAULT 0, helpers_lost INTEGER NOT NULL DEFAULT 0,
     questions INTEGER NOT NULL DEFAULT 0, checks INTEGER NOT NULL DEFAULT 0,
     nudges INTEGER NOT NULL DEFAULT 0, wakes INTEGER NOT NULL DEFAULT 0,
     compactions INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (memory_id, day))`);
}

/** routines' column of its run options, added when missing. */
function addRoutineOptions(sqlite: Database): void {
  const columns = sqlite.query('PRAGMA table_info(routines)').all() as { name: string }[];
  if (!columns.some((c) => c.name === 'options'))
    sqlite.exec('ALTER TABLE routines ADD COLUMN options TEXT');
}

/** chat_drafts' column of the Master page's picks, added when missing. */
function addDraftPicks(sqlite: Database): void {
  const columns = sqlite.query('PRAGMA table_info(chat_drafts)').all() as { name: string }[];
  if (!columns.some((c) => c.name === 'picks'))
    sqlite.exec("ALTER TABLE chat_drafts ADD COLUMN picks TEXT NOT NULL DEFAULT '[]'");
}

/** routine_runs.data, added when missing. */
function addRunData(sqlite: Database): void {
  const columns = sqlite.query('PRAGMA table_info(routine_runs)').all() as { name: string }[];
  if (!columns.some((c) => c.name === 'data'))
    sqlite.exec('ALTER TABLE routine_runs ADD COLUMN data TEXT');
}

/** removed_sessions' columns of step 47, each added when missing. */
function addRemovedColumns(sqlite: Database): void {
  const have = new Set(
    (sqlite.query('PRAGMA table_info(removed_sessions)').all() as { name: string }[]).map(
      (c) => c.name,
    ),
  );
  for (const [column, type] of [
    ['project_id', 'TEXT'],
    ['work_item_id', 'TEXT'],
    ['work_item_key', 'TEXT'],
    ['started_at', 'INTEGER'],
  ] as const) {
    if (!have.has(column)) sqlite.exec(`ALTER TABLE removed_sessions ADD COLUMN ${column} ${type}`);
  }
}

/**
 * Columns added after a code step that writes rows with today's schema (step
 * 4's backfill inserts work items and pull requests): migrate() adds them
 * before running such a step on an older store, and their own steps (6, 8, 10)
 * add whatever is still missing.
 */
const LATER_COLUMNS: readonly (readonly [table: string, column: string, type: string])[] = [
  ['work_items', 'sync_error', 'TEXT'],
  ['work_items', 'sync_attempt_at', 'INTEGER'],
  ['work_items', 'sync_failures', 'INTEGER NOT NULL DEFAULT 0'],
  ['work_items', 'sync_etag', 'TEXT'],
  ['pull_requests', 'sync_error', 'TEXT'],
  ['pull_requests', 'sync_attempt_at', 'INTEGER'],
  ['pull_requests', 'sync_failures', 'INTEGER NOT NULL DEFAULT 0'],
  ['pull_requests', 'sync_etag', 'TEXT'],
  ['items', 'thumb_width', 'INTEGER'],
  ['items', 'thumb_height', 'INTEGER'],
  ['activity', 'agent_ms', 'INTEGER NOT NULL DEFAULT 0'],
  ['activity_days', 'agent_ms', 'INTEGER NOT NULL DEFAULT 0'],
  ['projects', 'issue_key_prefix', 'TEXT'],
  ['projects', 'issue_key_by', 'TEXT'],
  ['sessions', 'process_started_at', 'INTEGER'],
  ['hosted_sessions', 'prompted_at', 'INTEGER'],
  ['hosted_sessions', 'exit_reason', 'TEXT'],
  ['work_records', 'key', 'TEXT'],
  ['work_records', 'closed_by', 'TEXT'],
  ['activity', 'cache_at', 'INTEGER'],
  ['activity', 'cache_lifetime', 'INTEGER'],
  ['activity', 'cache_from', 'TEXT'],
  ['activity', 'cache_tokens', 'INTEGER'],
  ['hosted_sessions', 'keep_awake', 'INTEGER NOT NULL DEFAULT 0'],
  ['hosted_sessions', 'slept_at', 'INTEGER'],
  ['hosted_sessions', 'slept_why', 'TEXT'],
  ['hosted_sessions', 'archived_at', 'INTEGER'],
  ['hosted_sessions', 'archived_why', 'TEXT'],
  ['hosted_sessions', 'restart_resumed_at', 'INTEGER'],
  ['hosted_sessions', 'cut_busy', 'INTEGER'],
  ['sessions', 'archived_at', 'INTEGER'],
  ['sessions', 'archived_why', 'TEXT'],
  ['sessions', 'icon', 'TEXT'],
  ['projects', 'icon', 'TEXT'],
  ['sessions', 'given_title', 'TEXT'],
  ['hosted_sessions', 'start_options', 'TEXT'],
];
const LATER_COLUMNS_STEP = 6;

function addLaterColumns(sqlite: Database): void {
  for (const [table, column, type] of LATER_COLUMNS) {
    const columns = sqlite.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (columns.length === 0 || columns.some((c) => c.name === column)) continue;
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  sqlite.exec(REMOVED_TABLES);
  addRemovedColumns(sqlite);
}

/** The reviewer's columns on suggestions (each added once), its runs and its notes. */
function addReviewer(db: Db): void {
  const have = new Set(
    (db.sqlite.query('PRAGMA table_info(suggestions)').all() as { name: string }[]).map(
      (c) => c.name,
    ),
  );
  for (const column of [
    'verdict',
    'verdict_reason',
    'verdict_rule',
    'topic',
    'draft',
    'batch_id',
    'merged_into',
  ]) {
    if (!have.has(column)) db.sqlite.exec(`ALTER TABLE suggestions ADD COLUMN ${column} TEXT`);
  }
  db.sqlite.exec(
    `CREATE INDEX IF NOT EXISTS suggestions_batch ON suggestions (batch_id);
     CREATE TABLE IF NOT EXISTS improve_runs (
       id TEXT PRIMARY KEY, mode TEXT NOT NULL DEFAULT 'review', trigger TEXT NOT NULL,
       started_at INTEGER NOT NULL, ended_at INTEGER, suggestions INTEGER NOT NULL DEFAULT 0,
       verdicts INTEGER NOT NULL DEFAULT 0, model TEXT, claude_session_id TEXT, turns INTEGER,
       tool_calls INTEGER NOT NULL DEFAULT 0, cost_usd REAL, input_tokens INTEGER,
       output_tokens INTEGER, outcome TEXT NOT NULL, error TEXT);
     CREATE INDEX IF NOT EXISTS improve_runs_started ON improve_runs (started_at);
     CREATE TABLE IF NOT EXISTS improve_notes (
       id TEXT PRIMARY KEY, text TEXT NOT NULL, run_id TEXT, created_at INTEGER NOT NULL);`,
  );
}

/** The owner's decision on a proposed change: its columns on suggestions, each added once. */
function addDecision(db: Db): void {
  const have = new Set(
    (db.sqlite.query('PRAGMA table_info(suggestions)').all() as { name: string }[]).map(
      (c) => c.name,
    ),
  );
  for (const [column, type] of [
    ['decided_at', 'INTEGER'],
    ['decided_by', 'TEXT'],
    ['approved_text', 'TEXT'],
    ['rejected_reason', 'TEXT'],
    ['rejected_quick', 'TEXT'],
  ] as const) {
    if (!have.has(column)) db.sqlite.exec(`ALTER TABLE suggestions ADD COLUMN ${column} ${type}`);
  }
}

/** The user_version a database has once every migration has run. */
export const SCHEMA_VERSION = MIGRATIONS.length;

/**
 * Drizzle's database over the store. Its bun:sqlite driver answers a query's `run()` with the
 * statement's bun:sqlite `Changes` (the prepared query returns `stmt.run(...)`), while its
 * BunSQLiteDatabase types that answer `void`: named here as it is, so a write can tell how many
 * rows it changed. Through `unknown`, since TypeScript holds `void` and `Changes` apart.
 */
type Drizzle = BaseSQLiteDatabase<'sync', Changes, typeof schema>;

const connect = (sqlite: Database) =>
  Object.assign(drizzle(sqlite, { schema }) as unknown as Drizzle, { sqlite });

export type Db = ReturnType<typeof connect>;

/** How long a statement waits for another process to be done with the store. */
const BUSY_MS = 15_000;

/**
 * Write-ahead logging, which a new store is switched to once. SQLite takes the switch's lock from
 * within a read, where it answers "database is locked" at once instead of waiting busy_timeout, so
 * that two processes switching the same store cannot wait for each other: asked again here.
 */
function useWal(sqlite: Database, busyMs: number): void {
  const until = Date.now() + busyMs;
  for (;;) {
    try {
      sqlite.exec('PRAGMA journal_mode = WAL');
      return;
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : '';
      if (!code.startsWith('SQLITE_BUSY') || Date.now() > until) throw error;
      Bun.sleepSync(10);
    }
  }
}

/** `busyMs`: how long a statement waits for another process, for a caller who cannot wait as long. */
export function open(path = dbPath(), busyMs = BUSY_MS): Db {
  makeDataFolder();
  mkdirSync(filesDir(), { recursive: true });
  const sqlite = new Database(path, { create: true });
  // The wait first: every statement after it, the switch to WAL included, may meet another process.
  sqlite.exec(`PRAGMA busy_timeout = ${busyMs}`);
  useWal(sqlite, busyMs);
  const db = connect(sqlite);
  migrate(db);
  sqlite.exec('PRAGMA foreign_keys = ON');
  return db;
}

/** How many migrations a database has run. */
export const userVersion = (sqlite: Database): number =>
  (sqlite.query('PRAGMA user_version').get() as { user_version: number }).user_version;

function migrate(db: Db) {
  const { sqlite } = db;
  if (userVersion(sqlite) >= MIGRATIONS.length) return;
  // Rebuilding a table needs foreign keys off, and the pragma is ignored inside
  // a transaction; they are turned on once every step has run.
  sqlite.exec('PRAGMA foreign_keys = OFF');
  for (;;) {
    // Immediate: two processes opening an old store at once take turns, and
    // the second finds the version already moved on.
    const more = sqlite
      .transaction(() => {
        const version = userVersion(sqlite);
        const step = MIGRATIONS[version];
        if (step === undefined) return false;
        if (typeof step === 'string') sqlite.exec(step);
        else {
          if (version < LATER_COLUMNS_STEP) addLaterColumns(sqlite);
          step(db);
        }
        sqlite.exec(`PRAGMA user_version = ${version + 1}`);
        return true;
      })
      .immediate();
    if (!more) break;
  }
  const broken = sqlite.query('PRAGMA foreign_key_check').all();
  if (broken.length > 0) {
    console.warn(`vitrine: ${broken.length} rows point at rows that do not exist`);
  }
}

/**
 * Runs `fn` in a transaction (a savepoint inside another one) that takes the write lock as it
 * begins (BEGIN IMMEDIATE). The session daemon writes the same store from its own process: a
 * transaction begun as a reader that writes after the daemon wrote fails at once with "database
 * is locked" (its snapshot is stale, and the busy timeout does not apply), where this one waits.
 */
export function atomic<T>(db: Db, fn: () => T): T {
  return db.sqlite.transaction(fn).immediate();
}

/** A new id: a UUIDv7, so ids sort by creation time. */
export const newId = (): string => Bun.randomUUIDv7();

/** Changes whenever another process writes to the database. */
export function dataVersion(db: Db): number {
  return (db.sqlite.query('PRAGMA data_version').get() as { data_version: number }).data_version;
}

/**
 * Changes whenever anything is written to the database: by another connection (dataVersion, which
 * leaves out this connection's own commits) or by this one, whose changed rows SQLite counts. A
 * write that is rolled back moves it too. Costs two reads of a counter, no table.
 */
export function storeVersion(db: Db): string {
  const { own } = db.sqlite.query('SELECT total_changes() AS own').get() as { own: number };
  return `${dataVersion(db)}:${own}`;
}
