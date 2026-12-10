import { google, type people_v1 } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';

export interface Contact {
  /** People API resource name, e.g. people/c123. */
  resourceName: string;
  name: string | null;
  emails: string[];
  phones: string[];
  /** Formatted postal addresses, as Google shows them. */
  addresses: string[];
  /** Spouse, child and other relations, as "type: name". */
  relations: string[];
  /** When the contact was last changed, ISO timestamp. */
  updatedAt: string | null;
}

const PERSON_FIELDS = 'names,emailAddresses,phoneNumbers,addresses,relations,metadata';

function toContact(person: people_v1.Schema$Person): Contact {
  const source = person.metadata?.sources?.find((s) => s.type === 'CONTACT');
  return {
    resourceName: person.resourceName ?? '',
    name: person.names?.[0]?.displayName ?? null,
    emails: (person.emailAddresses ?? []).flatMap((e) => (e.value ? [e.value] : [])),
    phones: (person.phoneNumbers ?? []).flatMap((p) => (p.value ? [p.value] : [])),
    addresses: (person.addresses ?? []).flatMap((a) =>
      a.formattedValue ? [a.formattedValue.replace(/\n/g, ', ')] : [],
    ),
    relations: (person.relations ?? []).flatMap((r) =>
      r.person ? [`${r.formattedType ?? r.type ?? 'relation'}: ${r.person}`] : [],
    ),
    updatedAt: source?.updateTime ?? null,
  };
}

/** Every contact in "My Contacts", following pagination. Read-only. */
export async function listContacts(auth: OAuth2Client): Promise<Contact[]> {
  const people = google.people({ version: 'v1', auth });
  const contacts: Contact[] = [];
  let pageToken: string | undefined;
  do {
    const response = await people.people.connections.list({
      resourceName: 'people/me',
      personFields: PERSON_FIELDS,
      pageSize: 1000,
      pageToken,
    });
    contacts.push(...(response.data.connections ?? []).map(toContact));
    pageToken = response.data.nextPageToken ?? undefined;
  } while (pageToken);
  return contacts;
}

/** Case-insensitive match on name, email or phone digits. */
export function matchesQuery(contact: Contact, query: string): boolean {
  const q = query.toLowerCase();
  const digits = query.replace(/\D/g, '');
  return (
    (contact.name?.toLowerCase().includes(q) ?? false) ||
    contact.emails.some((e) => e.toLowerCase().includes(q)) ||
    (digits.length >= 4 && contact.phones.some((p) => p.replace(/\D/g, '').includes(digits)))
  );
}

export interface ContactEdits {
  addEmails?: string[];
  removeEmails?: string[];
  addPhones?: string[];
  removePhones?: string[];
  addAddresses?: string[];
  removeAddresses?: string[];
  /** Relations to add, e.g. { type: 'spouse', person: 'Sophie' }. */
  addRelations?: { type: string; person: string }[];
  /** Remove the one relation whose person contains this. */
  removeRelations?: string[];
}

const digitsOf = (s: string): string => s.replace(/\D/g, '');

/**
 * Removes the one entry that `match` picks out, failing if none or several
 * do, so a loose pattern cannot delete more than was meant.
 */
function removeOne<T>(items: T[], pattern: string, match: (item: T) => boolean, what: string): T[] {
  const hits = items.filter(match);
  if (hits.length === 0) throw new Error(`No ${what} matches "${pattern}"`);
  if (hits.length > 1)
    throw new Error(`"${pattern}" matches ${hits.length} ${what}s; be more specific`);
  return items.filter((item) => item !== hits[0]);
}

/**
 * Applies edits to a person's emails, phones, addresses and relations and returns the
 * new lists plus the People API field names that changed. Entries not named
 * in the edits are passed back exactly as Google returned them.
 *
 * Removal matches case-insensitively on a substring: of the email, of the
 * formatted address, of the relation's person, or of the phone's digits.
 */
export function applyEdits(
  person: people_v1.Schema$Person,
  edits: ContactEdits,
): { person: people_v1.Schema$Person; fields: string[] } {
  let emails = [...(person.emailAddresses ?? [])];
  let phones = [...(person.phoneNumbers ?? [])];
  let addresses = [...(person.addresses ?? [])];
  let relations = [...(person.relations ?? [])];
  const fields = new Set<string>();

  for (const p of edits.removeEmails ?? []) {
    emails = removeOne(
      emails,
      p,
      (e) => (e.value ?? '').toLowerCase().includes(p.toLowerCase()),
      'email',
    );
    fields.add('emailAddresses');
  }
  for (const p of edits.removePhones ?? []) {
    const d = digitsOf(p);
    if (d.length < 4) throw new Error(`Phone pattern "${p}" needs at least 4 digits`);
    phones = removeOne(phones, p, (ph) => digitsOf(ph.value ?? '').includes(d), 'phone');
    fields.add('phoneNumbers');
  }
  for (const p of edits.removeAddresses ?? []) {
    addresses = removeOne(
      addresses,
      p,
      (a) => (a.formattedValue ?? '').toLowerCase().includes(p.toLowerCase()),
      'address',
    );
    fields.add('addresses');
  }
  for (const p of edits.removeRelations ?? []) {
    relations = removeOne(
      relations,
      p,
      (r) => (r.person ?? '').toLowerCase().includes(p.toLowerCase()),
      'relation',
    );
    fields.add('relations');
  }
  for (const value of edits.addEmails ?? []) {
    emails.push({ value, type: 'home' });
    fields.add('emailAddresses');
  }
  for (const value of edits.addPhones ?? []) {
    phones.push({ value, type: 'mobile' });
    fields.add('phoneNumbers');
  }
  for (const formattedValue of edits.addAddresses ?? []) {
    addresses.push({ formattedValue, type: 'home' });
    fields.add('addresses');
  }
  for (const { type, person: name } of edits.addRelations ?? []) {
    relations.push({ person: name, type });
    fields.add('relations');
  }

  return {
    person: { ...person, emailAddresses: emails, phoneNumbers: phones, addresses, relations },
    fields: [...fields],
  };
}

export async function getPerson(
  auth: OAuth2Client,
  resourceName: string,
): Promise<people_v1.Schema$Person> {
  const people = google.people({ version: 'v1', auth });
  const response = await people.people.get({ resourceName, personFields: PERSON_FIELDS });
  return response.data;
}

/**
 * Writes the edited fields back. The etag from `getPerson` makes Google
 * refuse the write if the contact changed in between.
 */
export async function updateContact(
  auth: OAuth2Client,
  person: people_v1.Schema$Person,
  fields: string[],
): Promise<Contact> {
  const people = google.people({ version: 'v1', auth });
  const response = await people.people.updateContact({
    resourceName: person.resourceName!,
    updatePersonFields: fields.join(','),
    personFields: PERSON_FIELDS,
    requestBody: {
      etag: person.etag,
      emailAddresses: person.emailAddresses,
      phoneNumbers: person.phoneNumbers,
      addresses: person.addresses,
      relations: person.relations,
    },
  });
  return toContact(response.data);
}

export { toContact };
