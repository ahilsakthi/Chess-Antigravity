-- 004 (user_version 4): close the INSERT OR REPLACE hole found by the independent audit (build guide Section 10).
-- With recursive_triggers OFF (the SQLite default) a REPLACE deletes the old row WITHOUT firing DELETE triggers, which
-- bypassed every zero-takeback guard. The connection sets PRAGMA recursive_triggers = ON on open (and now verifies it), and these
-- BEFORE INSERT triggers are a second line of defence that does not depend on the pragma, but ONLY for a re-insert of the SAME id:
-- a REPLACE that collides on a different unique key (one-active-game index, games.external_id) is closed by migration 006.
CREATE TRIGGER trg_no_replace_active_game BEFORE INSERT ON games
WHEN EXISTS (SELECT 1 FROM games WHERE id = NEW.id AND status = 'ACTIVE')
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: an active game cannot be replaced'); END;

CREATE TRIGGER trg_no_replace_active_move BEFORE INSERT ON game_moves
WHEN EXISTS (SELECT 1 FROM game_moves m JOIN games g ON g.id = m.game_id
             WHERE g.status = 'ACTIVE' AND (m.id = NEW.id OR (m.game_id = NEW.game_id AND m.ply = NEW.ply)))
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: a committed move cannot be replaced'); END;

-- Audit M1: `source` and `engine_profile` were not part of the identity of an ACTIVE game, so a normal game could be relabelled
-- IN_APP_BRIDGE and then ended with no result at the bridge cap.
DROP TRIGGER trg_active_game_identity;
CREATE TRIGGER trg_active_game_identity BEFORE UPDATE ON games
WHEN OLD.status = 'ACTIVE'
 AND (NEW.id IS NOT OLD.id OR NEW.starting_fen IS NOT OLD.starting_fen OR NEW.player_color IS NOT OLD.player_color
   OR NEW.time_control_initial_sec IS NOT OLD.time_control_initial_sec
   OR NEW.time_control_increment_sec IS NOT OLD.time_control_increment_sec
   OR NEW.source IS NOT OLD.source OR NEW.engine_profile IS NOT OLD.engine_profile)
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: the identity of an active game is immutable'); END;
