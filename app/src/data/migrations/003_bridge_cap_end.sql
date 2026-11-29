-- 003 (user_version 3): the Opening-to-Middlegame Bridge ends at its 15-move cap with NO result (FR-OPEN-10, build guide M-9).
-- Migration 002 only allowed ACTIVE -> COMPLETED with a real result. A BRIDGE game that reached 30 plies (15 moves each)
-- may now complete with result '*' and termination_reason 'BRIDGE_CAP'. Nothing else changes: every other game still needs
-- a real result, an early BRIDGE end is refused here as well, and no move is ever reversed (the zero-takeback triggers
-- on game_moves, current_fen and the clocks are untouched).
DROP TRIGGER trg_game_status_transition;
CREATE TRIGGER trg_game_status_transition BEFORE UPDATE OF status ON games
WHEN NEW.status IS NOT OLD.status
 AND NOT (OLD.status = 'ACTIVE' AND NEW.status = 'COMPLETED' AND (
        NEW.result IN ('1-0','0-1','1/2-1/2')
        OR (NEW.result = '*' AND OLD.source = 'IN_APP_BRIDGE' AND NEW.termination_reason = 'BRIDGE_CAP'
            AND (SELECT COUNT(*) FROM game_moves WHERE game_id = OLD.id) >= 30)))
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: a game can only go from ACTIVE to COMPLETED'); END;
