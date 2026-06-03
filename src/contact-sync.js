'use strict';

const { xeroRequest } = require('./xero-client');

async function findOrCreateContact(invoice) {
  const { Contact } = invoice;
  if (!Contact) throw new Error('Invoice has no Contact');

  const { EmailAddress: email, Name: name } = Contact;

  if (email) {
    const result = await xeroRequest('B', 'GET',
      `Contacts?where=${encodeURIComponent(`EmailAddress="${email}"`)}`
    );
    if (result.Contacts?.length > 0) return result.Contacts[0];
  }

  if (name) {
    const escaped = name.replace(/"/g, '\\"');
    const result = await xeroRequest('B', 'GET',
      `Contacts?where=${encodeURIComponent(`Name="${escaped}"`)}`
    );
    if (result.Contacts?.length > 0) return result.Contacts[0];
  }

  const newContact = { Name: Contact.Name };
  if (email) newContact.EmailAddress = email;
  if (Contact.FirstName) newContact.FirstName = Contact.FirstName;
  if (Contact.LastName) newContact.LastName = Contact.LastName;
  if (Contact.Phones?.length) newContact.Phones = Contact.Phones;

  const created = await xeroRequest('B', 'PUT', 'Contacts', { Contacts: [newContact] });
  return created.Contacts[0];
}

module.exports = { findOrCreateContact };
