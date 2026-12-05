-- 006 (user_version 6): INSERT guards that do NOT depend on PRAGMA recursive_triggers (audit M1, re-audit).
-- Correction to the header of 004: with recursive_triggers OFF, INSERT OR REPLACE deletes the conflicting row WITHOUT firing DELETE
-- triggers, and 004 only refused re-inserting the SAME id. A REPLACE that collides on another unique key (the one-active-game
-- partial index, or games.external_id) would still delete an ACTIVE game (and its moves, via ON DELETE CASCADE), and a REPLACE of a
-- locked woodpecker_sets row would swap it for an unlocked one. BEFORE INSERT triggers run before any conflict is resolved, so these
-- hold whatever the pragma says (the connection layer additionally verifies the pragma is ON).
CREATE TRIGGER trg_no_second_active_game BEFORE INSERT ON games
WHEN NEW.status = 'ACTIVE' AND EXISTS (SELECT 1 FROM games WHERE status = 'ACTIVE' AND id != NEW.id)
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: another game is already active and cannot be replaced'); END;

CREATE TRIGGER trg_no_replace_active_game_external_id BEFORE INSERT ON games
WHEN NEW.external_id IS NOT NULL AND EXISTS (SELECT 1 FROM games WHERE status = 'ACTIVE' AND external_id = NEW.external_id)
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: an active game cannot be replaced'); END;

CREATE TRIGGER trg_wp_no_replace_locked_set BEFORE INSERT ON woodpecker_sets
WHEN EXISTS (SELECT 1 FROM woodpecker_sets WHERE id = NEW.id AND locked_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'Woodpecker set is locked: it cannot be replaced after Cycle 1 starts'); END;
