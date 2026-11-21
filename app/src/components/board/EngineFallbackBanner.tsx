/** §6.1.5: native engine crashed → WASM fallback from the exact same position, never reset or rolled back. */
export function EngineFallbackBanner({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div className="banner banner-warn" role="status">
      ⚙ The main engine stopped, so a backup engine took over (a bit weaker). Your game continues from the same position.
    </div>
  );
}
