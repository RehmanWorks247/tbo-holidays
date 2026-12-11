'use client';

import { BedDouble, Plane } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

import { HotelSearchForm } from '@/features/hotel-search/components/hotel-search-form';
import { useSitePreferences } from '@/providers/site-preferences-provider';

import styles from './holiday-collections.module.css';
import { holidayChoiceHref, type HolidayType, holidayTypes } from './holiday-types';
import { addNights } from './itinerary';

export function CollectionDirectory() {
  return (
    <div lang="en" dir="ltr" className={styles.directory}>
      <header>
        <h1>Holiday types</h1>
        <p>Explore places to stay or build a package enquiry around the way you travel.</p>
      </header>
      <div className={styles.grid}>
        {holidayTypes.map((category) => (
          <Link
            key={category.slug}
            href={`/holiday-types/${category.slug}`}
            className={styles.card}
          >
            <div className={styles.photo}>
              <Image
                src={`/images/${category.photo}`}
                alt={category.alt}
                fill
                sizes="(max-width: 700px) 100vw, 33vw"
              />
            </div>
            <div className={styles.caption}>
              <h2>{category.title}</h2>
              <p>{category.description}</p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function CollectionPage({ category, today }: { category: HolidayType; today: string }) {
  const { currency } = useSitePreferences();
  return (
    <article className={styles.landing} lang="en" dir="ltr">
      <nav aria-label="Breadcrumb">
        <Link href="/">Home</Link> / <Link href="/holiday-types">Holiday types</Link> /{' '}
        {category.title}
      </nav>
      <header className={styles.feature}>
        <div className={styles.intro}>
          <h1>{category.title}</h1>
          <p>{category.description}</p>
        </div>
        <div className={styles.featurePhoto}>
          <Image
            src={`/images/${category.photo}`}
            alt={category.alt}
            fill
            sizes="(max-width: 700px) 100vw, 52vw"
            preload
          />
        </div>
      </header>
      <div className={category.searchByPrice ? styles.budget : styles.body}>
        <section>
          <h2>Planning your stay</h2>
          <p>{category.guidance}</p>
        </section>
        {category.searchByPrice ? (
          <section className={styles.priceSearch}>
            <h2>Search by lowest price</h2>
            <HotelSearchForm
              initialSearch={{
                destination: 'Dubai',
                checkIn: addNights(today, 7),
                checkOut: addNights(today, 10),
                rooms: [{ adults: 2, childrenAges: [] }],
                currency,
                sort: 'price-asc',
              }}
            />
          </section>
        ) : (
          <section className={styles.choices}>
            <h2>Where to start</h2>
            {category.choices.map((choice) => {
              const Icon = choice.kind === 'hotels' ? BedDouble : Plane;
              return (
                <Link key={choice.name} href={holidayChoiceHref(choice, currency, today)}>
                  <Icon size={19} aria-hidden="true" />
                  <span>{choice.name}</span>
                </Link>
              );
            })}
            {category.choices.some((choice) => choice.kind === 'planner') && (
              <p>
                Package plans are editable enquiries. The travel team confirms fares and
                availability.
              </p>
            )}
          </section>
        )}
      </div>
    </article>
  );
}
