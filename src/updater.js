const { net } = require('electron');

const REPO = 'Kagiri12/Dormant-PoE-Leveling-Overlay';
const API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_URL = `https://github.com/${REPO}/releases`;

// "v1.2.3" / "1.2.3-beta.1" -> [1, 2, 3]
function parseVersion(v) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)] : null;
}

function isNewer(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

// Only ever open links that point at this project's GitHub pages.
function safeUrl(u) {
  return typeof u === 'string' && u.startsWith(`https://github.com/${REPO}/`) ? u : RELEASES_URL;
}

// Resolves to { ok: true, updateAvailable, current, latest, url } or { ok: false, error }.
async function checkForUpdate(currentVersion) {
  try {
    const res = await net.fetch(API_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Dormant-PoE-Leveling-Overlay' },
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 404) return { ok: false, error: 'No release has been published yet.' };
    if (!res.ok) return { ok: false, error: `GitHub answered with status ${res.status}.` };
    const data = await res.json();
    const latest = String(data.tag_name || data.name || '').replace(/^v/i, '');
    if (!parseVersion(latest)) return { ok: false, error: 'The latest release has no readable version number.' };
    return {
      ok: true,
      updateAvailable: isNewer(latest, currentVersion),
      current: currentVersion,
      latest,
      url: safeUrl(data.html_url),
    };
  } catch (err) {
    return { ok: false, error: 'Could not reach GitHub. Check your internet connection.' };
  }
}

module.exports = { checkForUpdate, isNewer, RELEASES_URL };
