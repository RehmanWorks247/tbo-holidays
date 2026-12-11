import { describe, expect, it } from 'vitest';

import { publishedDepartures } from './published-departures';

describe('published enquiry departures', () => {
  it('uses the city, aliases and supplied country to select relevant UK origins', () => {
    expect(publishedDepartures('Mecca')).toEqual(publishedDepartures('Jeddah', 'SA'));
    expect(publishedDepartures('  İstanbul ', 'tr')).toContain('EDI');
    expect(publishedDepartures('Dubai', 'ae')).toContain('GLA');
    expect(publishedDepartures('London', 'CA')).toEqual([]);
    expect(publishedDepartures('Dub')).toEqual([]);
    expect(publishedDepartures('')).toEqual([]);
  });

  it('combines independent airport listings and handles accents without partial city or country matches', () => {
    expect(publishedDepartures(' Reykjavík ', 'IS')).toEqual(['EDI', 'MAN']);
    expect(publishedDepartures('Tromsø', 'NO')).toEqual(['EDI', 'MAN']);
    expect(publishedDepartures('Beijing', 'CN')).toEqual(['EDI', 'MAN']);
    expect(publishedDepartures('Lahore', 'PK')).toEqual(['MAN']);
    expect(publishedDepartures('Lahore', 'US')).toEqual([]);
    expect(publishedDepartures('Dhaka', 'IN')).toEqual([]);
    expect(publishedDepartures('La', 'PK')).toEqual([]);
  });
  it('suggests Heathrow for the documented Tokyo and Kuala Lumpur airline routes', () => {
    expect(publishedDepartures('Tokyo', 'JP')).toEqual(['LHR']);
    expect(publishedDepartures('Kuala Lumpur', 'MY')).toEqual(['LHR']);
  });
});
