// Drop-in route for the existing React app: /tender renders the new module when the flag is on, the classic hub
// otherwise. Keeps the app's sidebar, header, auth and theme. No new dependencies.
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { resolveTenderRoute } from '../engine.js';
import { LiveProvider } from '../provider.js';
import '../ims-tender.js';

export default function TenderPage({ ClassicTenderHub, api, auth, currentUser, currentOrg, queryClient }) {
  const [params] = useSearchParams(); const navigate = useNavigate(); const host = useRef(null);
  const [route, setRoute] = useState(null);
  useEffect(() => { api.get('/tender/v2/flags').then(f => setRoute(resolveTenderRoute({ flags: f, orgId: currentOrg.id, query: Object.fromEntries(params) }))).catch(() => setRoute('classic')); }, [currentOrg.id, params]);
  useEffect(() => {
    if (route !== 'v2' || !host.current) return;
    const el = document.createElement('ims-tender');
    el.setAttribute('theme', document.documentElement.classList.contains('dark') ? 'dark' : 'light');
    el.style.setProperty('--ims-tender-offset', '72px');                      // height of the app header
    el.provider = new LiveProvider({ getToken: () => auth.getAccessToken(), user: { id: currentUser.id, name: currentUser.name, role: currentUser.jobTitle || 'Director' } });
    const onNav = e => navigate(e.detail.path);
    const onChange = () => ['live-compliance', 'nav-summary', 'notifications', 'tender'].forEach(k => queryClient.invalidateQueries({ queryKey: [k] })); // brief + sidebar update at once
    el.addEventListener('ims-tender:navigate', onNav);
    el.addEventListener('ims-tender:changed', onChange);
    host.current.replaceChildren(el);
    return () => { el.removeEventListener('ims-tender:navigate', onNav); el.removeEventListener('ims-tender:changed', onChange); };
  }, [route]);
  if (route === null) return null;
  if (route === 'classic') return <ClassicTenderHub />;
  return <div ref={host} style={{ minHeight: '100%' }} />;
}
