import type { AppState, StrategyId } from '../engine/types';

// Entity resolution from free text / ids to stable ids. Returns either a single
// id or an explicit ambiguity/miss so the copilot can ask or abstain.

export type Resolved = { ok: true; id: string; label: string } | { ok: false; error: string; candidates?: string[] };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

export const CAMPAIGN_SYNONYMS: [RegExp, string][] = [
  [/\blinked ?in\b|brand leader/, 'SC03'],
  [/\bdiscovery\b|bulk email|cold email|email campaign|brand discovery/, 'SC01'],
  [/reviv|dormant|past conversation/, 'SC06'],
  [/warm (partner )?intro|partner intro|alumni|introductions?\b/, 'SC02'],
  [/creator|referral/, 'SC05'],
  [/inbound|interest form|partner form|web form|\bform\b/, 'SC04'],
  [/collection|cash desk|acceleration desk/, 'SC07'],
  [/exclusiv|anchor|title sponsor|bids?\b/, 'SC08'],
];

export const STRATEGY_SYNONYMS: [RegExp, StrategyId][] = [
  [/\bs1\b|warm|network engine/, 'S1'],
  [/\bs2\b|inbound|fast.?track|package/, 'S2'],
  [/\bs3\b|cash (acceleration )?desk|collections?|acceleration/, 'S3'],
  [/\bs4\b|anchor|exclusiv/, 'S4'],
  [/\bs5\b|cold|outbound/, 'S5'],
];

export function resolveCampaign(st: AppState, q: string | undefined | null): Resolved | null {
  if (!q) return null;
  const n = norm(q);
  const camps = st.source.campaigns;
  const byId = camps.find((c) => c.sponsor_campaign_id.toLowerCase() === n.replace(/\s/g, ''));
  if (byId) return { ok: true, id: byId.sponsor_campaign_id, label: byId.campaign_name };
  const exact = camps.find((c) => norm(c.campaign_name) === n);
  if (exact) return { ok: true, id: exact.sponsor_campaign_id, label: exact.campaign_name };
  const contains = camps.filter((c) => norm(c.campaign_name).includes(n) || (n.length > 4 && n.includes(norm(c.campaign_name))));
  if (contains.length === 1) return { ok: true, id: contains[0].sponsor_campaign_id, label: contains[0].campaign_name };
  for (const [re, id] of CAMPAIGN_SYNONYMS) {
    if (re.test(n)) {
      const c = camps.find((x) => x.sponsor_campaign_id === id);
      if (c) return { ok: true, id, label: c.campaign_name };
    }
  }
  if (contains.length > 1)
    return { ok: false, error: `"${q}" matches several campaigns`, candidates: contains.map((c) => `${c.sponsor_campaign_id} ${c.campaign_name}`) };
  const byChannel = camps.filter((c) => norm(c.channel) === n);
  if (byChannel.length === 1) return { ok: true, id: byChannel[0].sponsor_campaign_id, label: byChannel[0].campaign_name };
  if (byChannel.length > 1)
    return { ok: false, error: `Channel "${q}" is used by several campaigns`, candidates: byChannel.map((c) => `${c.sponsor_campaign_id} ${c.campaign_name}`) };
  return { ok: false, error: `No campaign matches "${q}"`, candidates: camps.map((c) => `${c.sponsor_campaign_id} ${c.campaign_name}`) };
}

export function resolveStrategy(st: AppState, q: string | undefined | null): Resolved | null {
  if (!q) return null;
  const n = norm(q);
  const s = st.plan.strategies.find((x) => x.id.toLowerCase() === n || norm(x.name) === n || norm(x.short) === n);
  if (s) return { ok: true, id: s.id, label: s.name };
  for (const [re, id] of STRATEGY_SYNONYMS) if (re.test(n)) return { ok: true, id, label: st.plan.strategies.find((x) => x.id === id)!.name };
  const asCampaign = resolveCampaign(st, q);
  if (asCampaign?.ok)
    return { ok: false, error: `"${q}" is a campaign (${asCampaign.id} ${asCampaign.label}), not a strategy; pass it as campaign` };
  return { ok: false, error: `No strategy matches "${q}"`, candidates: st.plan.strategies.map((x) => `${x.id} ${x.name}`) };
}

export function resolveOwner(st: AppState, q: string | undefined | null): Resolved | null {
  if (!q) return null;
  const n = norm(q);
  const ppl = st.plan.people;
  const p =
    ppl.find((x) => x.id.toLowerCase() === n) ??
    ppl.find((x) => norm(x.name) === n) ??
    (ppl.filter((x) => norm(x.name).split(' ').includes(n)).length === 1 ? ppl.find((x) => norm(x.name).split(' ').includes(n)) : undefined);
  if (p) return { ok: true, id: p.id, label: p.name };
  return { ok: false, error: `No team member matches "${q}"`, candidates: ppl.map((x) => `${x.id} ${x.name}`) };
}

export function resolveBrand(st: AppState, q: string | undefined | null): Resolved | null {
  if (!q) return null;
  const n = norm(q);
  const bs = st.source.brands;
  const byId = bs.find((b) => b.brand_id.toLowerCase() === n);
  if (byId) return { ok: true, id: byId.brand_id, label: byId.brand_name };
  const exact = bs.filter((b) => norm(b.brand_name) === n);
  if (exact.length === 1) return { ok: true, id: exact[0].brand_id, label: exact[0].brand_name };
  const contains = bs.filter((b) => norm(b.brand_name).includes(n));
  if (contains.length === 1) return { ok: true, id: contains[0].brand_id, label: contains[0].brand_name };
  if (contains.length > 1)
    return { ok: false, error: `"${q}" matches ${contains.length} brands`, candidates: contains.slice(0, 12).map((b) => `${b.brand_id} ${b.brand_name}`) };
  return { ok: false, error: `No brand named "${q}" exists in the dataset` };
}

export function resolveOpportunity(st: AppState, q: string | undefined | null): Resolved | null {
  if (!q) return null;
  const n = norm(q);
  const os = st.source.opportunities;
  const byId = os.find((o) => o.opportunity_id.toLowerCase() === n.replace(/\s/g, ''));
  if (byId) return { ok: true, id: byId.opportunity_id, label: byId.opportunity_name };
  const byName = os.filter((o) => norm(o.opportunity_name) === n || norm(o.brand_name) === n);
  if (byName.length === 1) return { ok: true, id: byName[0].opportunity_id, label: byName[0].opportunity_name };
  const contains = os.filter((o) => norm(o.opportunity_name).includes(n));
  if (contains.length === 1) return { ok: true, id: contains[0].opportunity_id, label: contains[0].opportunity_name };
  if (contains.length > 1 || byName.length > 1) {
    const c = byName.length > 1 ? byName : contains;
    return { ok: false, error: `"${q}" matches ${c.length} opportunities`, candidates: c.slice(0, 10).map((o) => `${o.opportunity_id} ${o.opportunity_name}`) };
  }
  return { ok: false, error: `No opportunity matches "${q}"` };
}

export const INDUSTRIES = ['Food and beverage', 'Consumer products', 'Mobility', 'Education', 'Media', 'Personal care'];
export function resolveIndustry(q: string | undefined | null): Resolved | null {
  if (!q) return null;
  const n = norm(q);
  const syn: [RegExp, string][] = [
    [/food|beverage|f ?b\b|drink|snack/, 'Food and beverage'],
    [/consumer|d2c|lifestyle|fmcg/, 'Consumer products'],
    [/mobility|ev\b|auto|bike|ride/, 'Mobility'],
    [/educat|edtech|learning|career/, 'Education'],
    [/media|ott|music|content/, 'Media'],
    [/personal care|grooming|beauty/, 'Personal care'],
  ];
  const ex = INDUSTRIES.find((i) => norm(i) === n);
  if (ex) return { ok: true, id: ex, label: ex };
  for (const [re, v] of syn) if (re.test(n)) return { ok: true, id: v, label: v };
  return { ok: false, error: `No industry "${q}" in the dataset`, candidates: INDUSTRIES };
}
