import { expect, it } from 'vitest';
import { DEFAULT_STANDARDS, normalizeValue } from '../src/engine';

it('does what the README says', () => {
  const context = { type: 'Symbol', locale: 'en-US', standards: { ...DEFAULT_STANDARDS, names: [{ approved: 'Acme Router', variants: ['Acme Box'] }] } };
  expect(normalizeValue('  The acme-router  guide ', context, ['trim', 'spaces', 'names'])).toEqual({ value: 'The Acme Router guide', ruleIds: ['trim', 'spaces', 'names'] });
});
