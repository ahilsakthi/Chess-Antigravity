// The Lichess OAuth2 PKCE redirect URI (FR-LICH-01, BRD 8), defined once.
//
// Lichess rejects a custom scheme that is not a reverse-domain name: lila's oauth Protocol.RedirectUri allows
// http/https/ionic/capacitor and a short list of app schemes, plus any scheme that contains a dot, and answers
// anything else with "exotic redirect_uri scheme not allowed (use reverse domain notation like com.example://)".
// The scheme is therefore the Android applicationId, which is a reverse domain by construction. The redirect URI
// is not pre-registered with Lichess: the authorize request only has to use a scheme Lichess accepts, and the
// token request has to repeat the same value.
//
// Dependency-free on purpose: the platform deep-link reader, the OAuth client config and the tests all import it.
export const OAUTH_REDIRECT_URI = 'org.grandmasterforge.app://oauth/callback';
