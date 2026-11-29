-- 002 (user_version 2): zero-takeback hardening at the storage layer (BRD Invariant 2, build guide H-1).
-- Closes: rewriting game_moves rows (e.g. UPDATE game_moves SET game_id), editing games.current_fen or the clock
-- columns directly, reopening COMPLETED->ACTIVE, and aborting ACTIVE->ABORTED_SYSTEM then deleting.
-- Residual (cannot be expressed in SQL): chess legality of a hand-inserted move; that stays in GameService.

-- 1. Committed moves: every identity / position / clock column is immutable (analysis & feedback columns stay writable).
DROP TRIGGER trg_no_move_rewrite;
CREATE TRIGGER trg_no_move_rewrite BEFORE UPDATE ON game_moves
WHEN NEW.id IS NOT OLD.id OR NEW.game_id IS NOT OLD.game_id OR NEW.ply IS NOT OLD.ply OR NEW.side IS NOT OLD.side
  OR NEW.fen_before IS NOT OLD.fen_before OR NEW.fen_after IS NOT OLD.fen_after
  OR NEW.uci IS NOT OLD.uci OR NEW.san IS NOT OLD.san
  OR NEW.client_move_id IS NOT OLD.client_move_id
  OR NEW.clock_remaining_ms IS NOT OLD.clock_remaining_ms OR NEW.time_spent_ms IS NOT OLD.time_spent_ms
  OR NEW.engine_name IS NOT OLD.engine_name OR NEW.engine_version IS NOT OLD.engine_version
  OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: committed moves are immutable'); END;

-- 2. A move can only be appended to an ACTIVE game: next ply, from the game's current position, by the side to move.
CREATE TRIGGER trg_move_extends_active_game BEFORE INSERT ON game_moves
WHEN (SELECT status FROM games WHERE id = NEW.game_id) = 'ACTIVE'
 AND (NEW.ply IS NOT (SELECT COALESCE(MAX(ply), 0) + 1 FROM game_moves WHERE game_id = NEW.game_id)
   OR NEW.fen_before IS NOT (SELECT current_fen FROM games WHERE id = NEW.game_id)
   OR NEW.side IS NOT (CASE WHEN instr(NEW.fen_before, ' b ') > 0 THEN 'BLACK' ELSE 'WHITE' END))
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: a move must extend the active game from its current position'); END;

-- 3. A new ACTIVE game starts at its starting position.
CREATE TRIGGER trg_active_game_starts_at_start BEFORE INSERT ON games
WHEN NEW.status = 'ACTIVE' AND NEW.current_fen IS NOT NEW.starting_fen
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: an active game must start at its starting position'); END;

-- 4. Status can only move ACTIVE -> COMPLETED (with a real result). No reopening, no ABORTED_SYSTEM escape.
CREATE TRIGGER trg_game_status_transition BEFORE UPDATE OF status ON games
WHEN NEW.status IS NOT OLD.status
 AND NOT (OLD.status = 'ACTIVE' AND NEW.status = 'COMPLETED' AND NEW.result IN ('1-0','0-1','1/2-1/2'))
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: a game can only go from ACTIVE to COMPLETED'); END;

-- 5. The identity of an ACTIVE game is fixed.
CREATE TRIGGER trg_active_game_identity BEFORE UPDATE ON games
WHEN OLD.status = 'ACTIVE'
 AND (NEW.id IS NOT OLD.id OR NEW.starting_fen IS NOT OLD.starting_fen OR NEW.player_color IS NOT OLD.player_color
   OR NEW.time_control_initial_sec IS NOT OLD.time_control_initial_sec
   OR NEW.time_control_increment_sec IS NOT OLD.time_control_increment_sec)
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: the identity of an active game is immutable'); END;

-- 6. current_fen of an ACTIVE game can only change to the last committed move's fen_after.
CREATE TRIGGER trg_active_fen_follows_moves BEFORE UPDATE ON games
WHEN OLD.status = 'ACTIVE' AND NEW.current_fen IS NOT OLD.current_fen
 AND NEW.current_fen IS NOT (SELECT fen_after FROM game_moves WHERE game_id = OLD.id ORDER BY ply DESC LIMIT 1)
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: current_fen must equal the last committed move'); END;

-- 7. Clocks of an ACTIVE game change only through the move / pause / heartbeat flow:
--    (a) move: the opponent's clock is untouched and the mover's clock equals the committed move's clock_remaining_ms;
--    (b) otherwise (pause, heartbeat, recovery, flag, finish): only the side to move's clock may change, and it can
--        only go down; a running->running checkpoint may advance clock_running_since by at most the time it charged
--        (+250 ms for the gap between two clock reads), so a checkpoint can never refund time.
CREATE TRIGGER trg_active_clock_flow BEFORE UPDATE ON games
WHEN OLD.status = 'ACTIVE'
 AND (NEW.white_clock_ms IS NOT OLD.white_clock_ms OR NEW.black_clock_ms IS NOT OLD.black_clock_ms
   OR NEW.clock_running_since IS NOT OLD.clock_running_since)
 AND NOT (
   (NEW.current_fen IS NOT OLD.current_fen
     AND CASE WHEN instr(OLD.current_fen, ' b ') > 0
           THEN NEW.white_clock_ms IS OLD.white_clock_ms
                AND NEW.black_clock_ms IS (SELECT clock_remaining_ms FROM game_moves WHERE game_id = OLD.id ORDER BY ply DESC LIMIT 1)
           ELSE NEW.black_clock_ms IS OLD.black_clock_ms
                AND NEW.white_clock_ms IS (SELECT clock_remaining_ms FROM game_moves WHERE game_id = OLD.id ORDER BY ply DESC LIMIT 1)
         END)
   OR
   (NEW.current_fen IS OLD.current_fen
     AND NEW.white_clock_ms <= OLD.white_clock_ms AND NEW.black_clock_ms <= OLD.black_clock_ms
     AND CASE WHEN instr(OLD.current_fen, ' b ') > 0 THEN NEW.white_clock_ms = OLD.white_clock_ms ELSE NEW.black_clock_ms = OLD.black_clock_ms END
     AND (OLD.clock_running_since IS NULL OR NEW.clock_running_since IS NULL
          OR (NEW.clock_running_since >= OLD.clock_running_since
              AND (julianday(NEW.clock_running_since) - julianday(OLD.clock_running_since)) * 86400000.0
                  - CASE WHEN instr(OLD.current_fen, ' b ') > 0
                      THEN OLD.black_clock_ms - NEW.black_clock_ms ELSE OLD.white_clock_ms - NEW.white_clock_ms END <= 250)))
 )
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: clocks change only through the move and pause flow'); END;
