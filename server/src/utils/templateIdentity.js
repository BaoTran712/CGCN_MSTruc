import templateCatalog from '../../../templateCatalog.js';

export const officialTemplates = templateCatalog;

export function templateKey(value) {
  const values = typeof value === 'object' && value
    ? [value.templateId, value.template_id, value.templateCode, value.template_code, value.id, value.code]
    : [value];
  for (const candidate of values) {
    const match = String(candidate || '').toLowerCase().match(/(?:^|[^a-z0-9])([12][a-d])(?=$|[^a-z0-9])/);
    if (match) return match[1];
  }
  return null;
}

// The persisted 1a/2a fields still mean proposal/plan for every pair.
export function pairedTemplate(value, kind) {
  const key = templateKey(value) || '1a';
  return officialTemplates.find(template => template.key === `${kind}${key[1]}`);
}

export function officialTemplate(value) {
  return officialTemplates.find(template => template.key === templateKey(value));
}
