import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { DestinationVisual } from '@/features/hotel-search/utils/destination-options';

import { DestinationOption } from './destination-option';

function render(option: DestinationVisual) {
  return renderToStaticMarkup(
    <DestinationOption
      id="choice"
      option={option}
      active={true}
      departureDate="2027-02-10"
      onActive={() => {}}
      onSelect={() => {}}
    />,
  );
}
const city = {
  kind: 'destination' as const,
  name: 'Remote City',
  hint: 'Argentina',
  countryCode: 'AR',
  location: 'Remote City',
  satellite: { sheet: 'e125bc470abc', cell: 255 },
  monthlyHighC: [24, 25, 24, 20, 18, 15, 16, 17, 18, 20, 21, 23],
};
describe('destination presentation', () => {
  it('describes the correct monthly climate and satellite cell for a place without a landmark photograph', () => {
    const markup = render(city);
    expect(markup).toContain('Satellite view around Remote City');
    expect(markup).toContain('/images/destinations/satellite/e125bc470abc.webp');
    expect(markup).toContain('background-position:100% 100%');
    expect(markup).toContain('February typical daytime high in Remote City, 25 degrees Celsius');
  });
  it('prioritizes a curated photograph and never labels a satellite swatch as a hotel photo', () => {
    expect(render({ ...city, location: 'Dubai', countryCode: 'AE' })).toContain(
      '/images/dubai.jpg'.replaceAll('/', '%2F'),
    );
    expect(render({ ...city, kind: 'hotel' })).not.toContain('Satellite view');
  });
});
