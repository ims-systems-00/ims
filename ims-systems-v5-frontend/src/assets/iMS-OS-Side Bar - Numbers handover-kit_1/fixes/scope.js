// D6 · Derive the score's scope from the organisation's own records, then ask the admin to confirm.
// inputs: counts from People (active), Business Premises, Business units, Inventory, Suppliers

export function deriveScope({ activePeople = 0, premises = 0, businessUnits = 0, vehicles = 0, liftingAssets = 0, contractorsOnSite = false, sector = null }) {
  const sizeBand = activePeople < 10 ? 'micro' : activePeople < 50 ? 'small' : activePeople < 250 ? 'medium' : 'large';
  return {
    family: sector || 'unknown',
    sizeBand,
    confirmed: false,
    attrs: { employs: activePeople, sites: premises, premises, units: businessUnits, vehicles, lifting: liftingAssets, contractor: contractorsOnSite ? 1 : 0 }
  };
}

/** Called when the admin confirms in Start here; the engine must recalculate required items after this. */
export function confirmScope(scope, answers) {
  return { ...scope, family: answers.sector, confirmed: true, confirmedAt: new Date().toISOString(), declarations: answers.declarations || [] };
}

export const SECTORS = ['construction', 'manufacturing', 'care', 'technology', 'professional', 'facilities', 'food', 'logistics', 'other'];
