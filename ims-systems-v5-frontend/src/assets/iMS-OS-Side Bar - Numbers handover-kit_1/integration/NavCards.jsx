// Drop-in for the existing React sidebar. Adds hover cards and the change flash without touching the sidebar's
// own markup. Render <NavCards sidebarRef={ref} /> once next to the sidebar. Off unless the `nav_cards` flag is on.
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { attachNavCards, flashNav } from '../components/ims-nav-card.js';
import { changes, modulesTouched } from '../fixes/navsummary.js';

// Live first (add to the existing QueryClient set-up): refresh the touched sidebar items as soon as a save succeeds.
//   new MutationCache({ onSuccess: (_d, _v, _c, m) => navRefresher.refresh(modulesTouched(m.meta?.url || m.options.mutationKey?.join('/'))) })
//   navRefresher = the existing nrt(queryClient) instance the live stream already uses.

// Map an existing sidebar element to its nav-summary id. Best: add data-nav-id="inventory" etc. to each item (a harmless
// attribute). Until then, the href, or the group's aria-label for expanders, is used.
const HREF_TO_ID = { '/': 'dashboard', '/tender': 'tender', '/inventory': 'inventory', '/training': 'training', '/risks': 'risks', '/incidents': 'incidents', '/ofi': 'ofi', '/suppliers': 'suppliers', '/tasks': 'tasks' };
const GROUP_TO_ID = { Documents: 'documents', Compliance: 'compliance', Audits: 'audits', Reviews: 'reviews' };
export const idOf = el => el.dataset.navId || HREF_TO_ID[el.getAttribute('href')] || GROUP_TO_ID[(el.getAttribute('aria-label') || '').replace(/^Expand /, '').split(',')[0]];

export function NavCards({ sidebarRef, orgId, enabled, isLive }) {
  const qc = useQueryClient(); const navigate = useNavigate(); const prev = useRef(null);
  useEffect(() => {
    if (!enabled || !sidebarRef.current) return;
    const key = ['nav-summary', orgId];
    const getItem = id => qc.getQueryData(key)?.items?.find(i => i.id === id);   // v2 items carry `lines`; legacy ones don't, so no card
    const detach = attachNavCards({ root: sidebarRef.current, itemSelector: 'a[href], button[aria-label^="Expand"]', idOf, getItem, isLive, navigate });
    // Flash when the cached summary changes (filled by the existing 5-min poll or the live module refresh)
    const unsub = qc.getQueryCache().subscribe(ev => {
      if (ev?.query?.queryKey?.[0] !== 'nav-summary' || ev.type !== 'updated') return;
      const next = ev.query.state.data?.items || []; const toSummary = x => ({ id: x.id, sub: x.sub, badge: x.badge ? { value: x.badge.value || 0 } : null });
      if (prev.current) for (const m of changes(prev.current.map(toSummary), next.map(toSummary))) {
        const el = [...sidebarRef.current.querySelectorAll('a[href], button[aria-label^="Expand"]')].find(e => idOf(e) === m.id); flashNav(el, m);
      }
      prev.current = next;
    });
    return () => { detach(); unsub(); };
  }, [enabled, orgId, sidebarRef, qc, navigate, isLive]);
  return null;
}
