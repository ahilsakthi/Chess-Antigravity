// About: licence of the app, the source-code link (GPL obligation, BRD Invariant 8) and the full third-party notices.
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import { Notices } from '../../components/common/Notices';
import { Card, ErrorNote, Loading, Screen } from '../../components/common/ui';

export function AboutScreen() {
  const s = useServices();
  const go = useNav((n) => n.go);
  const lic = useAsync(() => s.settings.licences(), []);
  return (
    <Screen title="About" subtitle="Free software, no warranty." actions={<button type="button" className="btn" onClick={() => go('settings')}>Settings</button>}>
      {lic.loading && <Loading />}
      <ErrorNote error={lic.error} />
      {lic.data && (
        <Card title={lic.data.app.name}>
          <p>Licence: <strong>{lic.data.app.licence}</strong>. The app contains GPL-licensed chess engines, so its complete source code is available to everyone who has the app.</p>
          <p>Source code: <a href={lic.data.sourceUrl} target="_blank" rel="noreferrer">{lic.data.sourceUrl}</a></p>
        </Card>
      )}
      <Card><Notices /></Card>
      {lic.data && (
        <Card title="Components in this build">
          <ul className="plain small">{lic.data.thirdParty.map((l) => <li key={l.name}>{l.name} — {l.licence}</li>)}</ul>
        </Card>
      )}
    </Screen>
  );
}
