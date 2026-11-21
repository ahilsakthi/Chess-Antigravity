/** D-17: shown when the app returns to the foreground with the game frozen. Tapping anywhere resumes. */
export function PauseOverlay({ onResume }: { onResume(): void }) {
  return (
    <button type="button" className="pause-overlay" onClick={onResume} aria-label="Paused — tap to resume">
      <span className="pause-title">Paused — tap to resume</span>
      <span className="pause-sub">Both clocks are frozen. This pause is logged in your stats.</span>
    </button>
  );
}
