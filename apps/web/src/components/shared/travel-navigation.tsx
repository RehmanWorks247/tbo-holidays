import { ArrowRight } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

import {
  holidayResultsHref,
  initialHolidaySearchDraft,
} from '@/features/holidays/holiday-results-query';
import { holidayTypes } from '@/features/holidays/holiday-types';

import styles from './site-chrome.module.css';

export type TravelPanel = 'destinations' | 'holiday-types';

// Public destination IDs disambiguate cities with the same name, e.g. Paris in France and Canada.
function destination(label: string, country: string, id = 'country:' + country) {
  return {
    label,
    href: holidayResultsHref({
      ...initialHolidaySearchDraft(),
      destination: id,
      destinationLabel: label,
      destinationCountryCode: country,
    }),
  };
}

const destinations = [
  {
    title: 'Short haul',
    links: [
      destination('Spain', 'ES'),
      destination('Greece', 'GR'),
      destination('Turkey', 'TR'),
      destination('Portugal', 'PT'),
      destination('Italy', 'IT'),
      destination('Cyprus', 'CY'),
      destination('Malta', 'MT'),
      destination('Croatia', 'HR'),
    ],
  },
  {
    title: 'Long haul',
    links: [
      destination('Dubai', 'AE', '115936'),
      destination('Maldives', 'MV'),
      destination('Bali', 'ID', '110670'),
      destination('Thailand', 'TH'),
      destination('Tokyo', 'JP', '148251'),
      destination('Hurghada', 'EG', '121580'),
      destination('Makkah', 'SA', '127891'),
      destination('Madinah', 'SA', '127340'),
    ],
  },
  {
    title: 'City breaks',
    links: [
      destination('Paris', 'FR', '131408'),
      destination('Amsterdam', 'NL', '109558'),
      destination('New York', 'US', '130452'),
      destination('Barcelona', 'ES', '110790'),
      destination('Rome', 'IT', '134622'),
      destination('Lisbon', 'PT', '146305'),
      destination('Marrakech', 'MA', '159351'),
      destination('Prague', 'CZ', '131864'),
    ],
  },
];

const collections = [
  {
    title: 'Holiday collections',
    links: holidayTypes.map(({ slug, title }) => ({
      href: '/holiday-types/' + slug,
      label: title,
    })),
  },
  {
    title: 'Plan your trip',
    links: [
      { label: 'Flights + Hotel', href: '/holidays' },
      { label: 'Hotels only', href: '/hotels' },
      { label: 'Search flights', href: '/flights' },
      { label: 'Explore destinations', href: '/destinations' },
    ],
  },
];

export function TravelNavigationPanel({ panel, close }: { panel: TravelPanel; close: () => void }) {
  const cities = panel === 'destinations';
  const groups = cities ? destinations : collections;
  const feature = cities
    ? {
        href: destination('Antalya', 'TR', '109471').href,
        photo: 'destinations/antalya.jpg',
        title: 'Explore Antalya',
      }
    : { href: '/holidays?planner=1', photo: 'makkah-skyline.jpg', title: 'Plan a two-city trip' };
  return (
    <div className={styles.flyout} id={'navigation-' + panel} lang="en">
      <div className={styles.flyoutGrid}>
        {groups.map(({ title, links }) => (
          <div key={title} className={styles.flyoutSection}>
            <h2>{title}</h2>
            <ul>
              {links.map(({ label, href }) => (
                <li key={href}>
                  <Link prefetch={false} href={href} onClick={close}>
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <Link className={styles.feature} href={feature.href} prefetch={false} onClick={close}>
          <Image
            src={'/images/' + feature.photo}
            fill
            alt=""
            sizes="(max-width: 480px) 100vw, 315px"
          />
          <span>
            {feature.title} <ArrowRight size={20} aria-hidden="true" />
          </span>
        </Link>
      </div>
      <Link className={styles.directory} href={'/' + panel} onClick={close}>
        {cities ? 'View all destinations' : 'View all holiday types'}
        <ArrowRight size={17} aria-hidden="true" />
      </Link>
    </div>
  );
}
