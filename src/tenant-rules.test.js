'use strict';

const { pickTenant, isExpectedTenant } = require('./tenant-rules');

const CBD = { tenantId: 'cbd', tenantName: 'TAEGA Pty Ltd' };
const RICH = { tenantId: 'rich', tenantName: 'TAEGA Richmond Pty Ltd' };

test('setup picks CBD for A and Richmond for B, whatever order Xero lists them', () => {
  for (const orgs of [[CBD, RICH], [RICH, CBD]]) {
    expect(pickTenant('A', orgs)).toBe(CBD);
    expect(pickTenant('B', orgs)).toBe(RICH);
  }
});

test('setup refuses when the right org is not connected', () => {
  expect(() => pickTenant('B', [CBD])).toThrow(/must be Richmond/);
  expect(() => pickTenant('A', [RICH])).toThrow(/must be CBD/);
});

test('setup refuses when more than one org fits', () => {
  const other = { tenantId: 'x', tenantName: 'Demo Company (AU)' };
  expect(() => pickTenant('A', [CBD, other, RICH])).toThrow(/2 of the connected orgs fit/);
});

test('Richmond rule is case-insensitive', () => {
  expect(isExpectedTenant('B', 'taega RICHMOND pty ltd')).toBe(true);
  expect(isExpectedTenant('A', 'taega RICHMOND pty ltd')).toBe(false);
});
