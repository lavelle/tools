import { describe, expect, it } from 'vitest';
import { applyEdits, matchesQuery, toContact } from './contacts.ts';

const person = {
  resourceName: 'people/c1',
  etag: 'e1',
  names: [{ displayName: 'Sam Lee' }],
  emailAddresses: [{ value: 'sam.lee@example.com', type: 'home' }],
  phoneNumbers: [{ value: '(555) 010-0199', type: 'mobile' }],
  addresses: [
    { formattedValue: '88 Example Ave\nSan Francisco, CA 94127\nUSA', type: 'home' },
    { formattedValue: '1 Work St\nOakland, CA', type: 'work' },
  ],
};

describe('applyEdits', () => {
  it('replaces one address and leaves the others untouched', () => {
    const { person: next, fields } = applyEdits(person, {
      removeAddresses: ['88 example'],
      addAddresses: ['80 Example Ave, San Francisco, CA 94127, USA'],
    });
    expect(fields).toEqual(['addresses']);
    expect(next.addresses).toEqual([
      person.addresses[1],
      { formattedValue: '80 Example Ave, San Francisco, CA 94127, USA', type: 'home' },
    ]);
    expect(next.emailAddresses).toEqual(person.emailAddresses);
  });

  it('removes a phone by its digits', () => {
    const { person: next, fields } = applyEdits(person, { removePhones: ['555-010-0199'] });
    expect(next.phoneNumbers).toEqual([]);
    expect(fields).toEqual(['phoneNumbers']);
  });

  it('refuses a pattern that matches nothing or several entries', () => {
    expect(() => applyEdits(person, { removeAddresses: ['nowhere'] })).toThrow(/No address/);
    expect(() => applyEdits(person, { removeAddresses: ['CA'] })).toThrow(/matches 2/);
  });
});

describe('relations', () => {
  it('adds and removes relations by name', () => {
    const withSpouse = applyEdits(person, { addRelations: [{ type: 'spouse', person: 'Elaine' }] });
    expect(withSpouse.fields).toEqual(['relations']);
    expect(withSpouse.person.relations).toEqual([{ person: 'Elaine', type: 'spouse' }]);
    const removed = applyEdits(withSpouse.person, { removeRelations: ['elaine'] });
    expect(removed.person.relations).toEqual([]);
  });
});

describe('toContact and matchesQuery', () => {
  it('flattens addresses and matches on phone digits', () => {
    const c = toContact(person);
    expect(c.addresses[0]).toBe('88 Example Ave, San Francisco, CA 94127, USA');
    expect(matchesQuery(c, '0100199')).toBe(true);
    expect(matchesQuery(c, 'lee')).toBe(true);
    expect(matchesQuery(c, 'nobody')).toBe(false);
  });
});
