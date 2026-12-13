// Turns a contact that was copied or shared from the phone's Contacts app
// (a vCard, or plain "name + phone" text) into a PhoneContact. Used where the
// browser cannot open the phone's contact list itself, such as on iPhone.
import type { PhoneContact, PhoneNumber } from '@/services/contactsService';

const PHONE_RE = /(?:\+|\(|\d)[\d\s().\-]{5,}\d/g;

const digitCount = (s: string) => s.replace(/\D/g, '').length;

const unescapeVCard = (s: string) =>
  s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();

function phoneType(params: string): string {
  const p = params.toLowerCase();
  if (p.includes('cell') || p.includes('mobile') || p.includes('iphone')) return 'mobile';
  if (p.includes('work')) return 'work';
  if (p.includes('home')) return 'home';
  if (p.includes('main')) return 'main';
  return 'other';
}

function parseVCard(text: string): PhoneContact | null {
  // Unfold continuation lines, then read only the first card
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  let name = '';
  let structuredName = '';
  let org = '';
  const phoneNumbers: PhoneNumber[] = [];
  const emails: string[] = [];
  let started = false;

  for (const line of lines) {
    const upper = line.toUpperCase();
    if (upper.startsWith('BEGIN:VCARD')) { started = true; continue; }
    if (!started) continue;
    if (upper.startsWith('END:VCARD')) break;

    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    // "item1.TEL;type=CELL" -> key TEL
    const key = head.split(';')[0].split('.').pop()!.toUpperCase();

    if (key === 'FN') name = unescapeVCard(value);
    else if (key === 'N') {
      const [last = '', first = '', middle = ''] = value.split(';').map(unescapeVCard);
      structuredName = [first, middle, last].filter(Boolean).join(' ');
    } else if (key === 'ORG') org = unescapeVCard(value.split(';')[0]);
    else if (key === 'TEL') {
      const number = value.replace(/^tel:/i, '').trim();
      if (digitCount(number) >= 5) {
        phoneNumbers.push({ number, type: phoneType(head), isPrimary: /pref/i.test(head) });
      }
    } else if (key === 'EMAIL') {
      const email = value.trim();
      if (email) emails.push(email);
    }
  }

  const finalName = name || structuredName || org;
  if (!finalName && phoneNumbers.length === 0) return null;
  if (phoneNumbers.length > 0 && !phoneNumbers.some(p => p.isPrimary)) phoneNumbers[0].isPrimary = true;
  return { id: crypto.randomUUID(), name: finalName, phoneNumbers, emails };
}

function parsePlainText(text: string): PhoneContact | null {
  const phoneNumbers: PhoneNumber[] = [];
  for (const match of text.match(PHONE_RE) || []) {
    const number = match.trim();
    const digits = digitCount(number);
    if (digits >= 7 && digits <= 15 && !phoneNumbers.some(p => p.number === number)) {
      phoneNumbers.push({ number, type: 'mobile', isPrimary: phoneNumbers.length === 0 });
    }
  }

  const emails = text.match(/[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/g) || [];

  // The name is the first line that still has letters once phones and emails are removed
  let name = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .replace(PHONE_RE, ' ')
      .replace(/[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/g, ' ')
      .replace(/^\s*(name|mobile|phone|tel|cell|home|work|iphone|main)\s*[:\-]\s*/i, '')
      .replace(/[\s,;:|\-]+$/g, '')
      .replace(/^[\s,;:|\-]+/g, '')
      .trim();
    if (/\p{L}/u.test(line) && !/^(mobile|phone|tel|cell|home|work|iphone|main)$/i.test(line)) {
      name = line;
      break;
    }
  }

  if (!name && phoneNumbers.length === 0) return null;
  return { id: crypto.randomUUID(), name, phoneNumbers, emails };
}

export function parseContactText(text: string): PhoneContact | null {
  const input = (text || '').trim();
  if (!input) return null;
  if (/BEGIN:VCARD/i.test(input)) return parseVCard(input);
  return parsePlainText(input.slice(0, 2000));
}
