import { describe, it, expect } from 'vitest';
import { parseContactText } from '@/lib/contactImport';

describe('contact copied or shared from the phone', () => {
  it('reads name and phones from an iPhone contact card', () => {
    const vcf = [
      'BEGIN:VCARD', 'VERSION:3.0', 'N:Mateiuc;Ciprian;;;', 'FN:Ciprian Mateiuc',
      'item1.TEL;type=CELL;type=VOICE;type=pref:+1 (555) 123-4567',
      'TEL;type=WORK:555-987-6543', 'EMAIL;type=INTERNET:cip@example.com', 'END:VCARD',
    ].join('\r\n');
    const c = parseContactText(vcf)!;
    expect(c.name).toBe('Ciprian Mateiuc');
    expect(c.phoneNumbers.map(p => p.number)).toEqual(['+1 (555) 123-4567', '555-987-6543']);
    expect(c.phoneNumbers[0]).toMatchObject({ type: 'mobile', isPrimary: true });
    expect(c.emails).toEqual(['cip@example.com']);
  });

  it('builds the name from the structured field when the display name is missing', () => {
    const c = parseContactText('BEGIN:VCARD\nN:Popescu;Ștefan;;;\nTEL:0722123456\nEND:VCARD')!;
    expect(c.name).toBe('Ștefan Popescu');
  });

  it('reads plain copied text with a name and a phone', () => {
    const c = parseContactText('John Smith\nmobile: (555) 222-3333')!;
    expect(c.name).toBe('John Smith');
    expect(c.phoneNumbers[0].number).toBe('(555) 222-3333');
  });

  it('reads name and phone on one line', () => {
    const c = parseContactText('Ana Pop +40 722 123 456')!;
    expect(c.name).toBe('Ana Pop');
    expect(c.phoneNumbers[0].number).toBe('+40 722 123 456');
  });

  it('accepts a phone number alone and returns nothing for empty text', () => {
    expect(parseContactText('555-222-3333')!.phoneNumbers).toHaveLength(1);
    expect(parseContactText('   ')).toBeNull();
  });
});
