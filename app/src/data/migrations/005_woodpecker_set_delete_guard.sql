-- 005 (user_version 5): a LOCKED Woodpecker set cannot be deleted row by row (audit L3). Its puzzle list was immutable but the set
-- itself (with its cycles, via ON DELETE CASCADE) could be removed and recreated, which defeats D-04 ("immutable after Cycle 1
-- starts"). The only way to remove a locked set is the whole-database wipe (Delete all data / Restore), which drops this trigger
-- and re-creates it from sqlite_master inside its own transaction (services/backup.ts wipeAllTables), so a failure rolls both back.
CREATE TRIGGER trg_wp_no_delete_locked_set BEFORE DELETE ON woodpecker_sets
WHEN OLD.locked_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'Woodpecker set is locked: it cannot be deleted after Cycle 1 starts'); END;
