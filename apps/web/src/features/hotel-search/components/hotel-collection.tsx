'use client';

import type { HotelPreviewStay, HotelSearchResult, MockHotelSearchRequest } from '@hotel/contracts';
import { Columns3, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { formatMoney } from '@/lib/format-money';
import { usePageMessages } from '@/providers/use-page-messages';

import type { useSavedHotels } from '../queries/use-saved-hotels';
import { serializeHotelSearch } from '../utils/search-params';
import { HotelCard } from './hotel-card';
import { HotelLocations } from './hotel-locations';
import styles from './hotel-shopping.module.css';

const comparisonLimit = 3;

export function HotelCollection({
  results,
  search,
  saved,
  previewStay,
}: {
  results: HotelSearchResult[];
  search: MockHotelSearchRequest;
  saved: ReturnType<typeof useSavedHotels>;
  previewStay?: HotelPreviewStay;
}) {
  const { locale } = usePageMessages();
  const [selection, setSelection] = useState<HotelSearchResult[]>([]);
  const [comparing, setComparing] = useState(false);
  const entries = selection.map(
    (item) => results.find(({ hotel }) => hotel.id === item.hotel.id) ?? item,
  );

  function toggle(result: HotelSearchResult) {
    setSelection((previous) => {
      if (previous.some(({ hotel }) => hotel.id === result.hotel.id))
        return previous.filter(({ hotel }) => hotel.id !== result.hotel.id);
      return previous.length < comparisonLimit ? [...previous, result] : previous;
    });
  }
  const hasRates = entries.some((entry) => entry.rates.length > 0);
  return (
    <>
      {results.length || entries.length ? (
        <div className={styles.tools} lang="en">
          <HotelLocations hotels={results.map(({ hotel }) => hotel)} />
          {entries.length ? (
            <Dialog open={comparing} onOpenChange={setComparing}>
              <DialogTrigger asChild>
                <button type="button" className={styles.tool} disabled={entries.length < 2}>
                  <Columns3 size={17} aria-hidden="true" /> Compare hotels ({entries.length})
                </button>
              </DialogTrigger>
              <DialogContent className={styles.dialog} lang="en">
                <DialogTitle>Compare your hotels</DialogTitle>
                <DialogDescription>
                  {hasRates
                    ? 'Stay totals and room terms come from your search. Check availability again when choosing a room.'
                    : 'Choose dates to see room prices and availability.'}
                </DialogDescription>
                <div
                  className={styles.tableViewport}
                  role="region"
                  aria-label="Hotel comparison"
                  tabIndex={0}
                >
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th scope="col">Hotel</th>
                        {entries.map(({ hotel }) => (
                          <th scope="col" key={hotel.id}>
                            <Link
                              href={`/hotels/${encodeURIComponent(hotel.id)}?${serializeHotelSearch(search)}`}
                            >
                              {hotel.name}
                            </Link>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <th scope="row">Location</th>
                        {entries.map(({ hotel }) => (
                          <td key={hotel.id}>
                            {[hotel.neighbourhood, hotel.city, hotel.countryCode]
                              .filter(Boolean)
                              .join(', ') || 'Not supplied'}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Star rating</th>
                        {entries.map(({ hotel }) => (
                          <td key={hotel.id}>
                            {hotel.starRating ? `${hotel.starRating} stars` : 'Not supplied'}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row">Guest score</th>
                        {entries.map(({ hotel }) => (
                          <td key={hotel.id}>
                            {hotel.reviewScore === undefined
                              ? 'Not supplied'
                              : `${hotel.reviewScore}/10`}
                          </td>
                        ))}
                      </tr>
                      {hasRates ? (
                        <>
                          <tr>
                            <th scope="row">
                              {previewStay ? 'Sample stay from' : 'Full stay from'}
                            </th>
                            {entries.map(({ hotel, rates }) => (
                              <td key={hotel.id}>
                                {rates[0] ? formatMoney(rates[0].price, locale) : 'Check dates'}
                              </td>
                            ))}
                          </tr>
                          {search.filters?.priceBasis === 'per-traveller' &&
                          entries.some(
                            ({ rates }) => rates[0]?.averagePerTraveller !== undefined,
                          ) ? (
                            <tr>
                              <th scope="row">Average per traveller</th>
                              {entries.map(({ hotel, rates }) => {
                                const rate = rates[0];
                                return (
                                  <td key={hotel.id}>
                                    {rate?.averagePerTraveller === undefined
                                      ? 'Unavailable'
                                      : formatMoney(
                                          {
                                            currency: rate.price.currency,
                                            totalAmount: rate.averagePerTraveller,
                                          },
                                          locale,
                                        )}
                                  </td>
                                );
                              })}
                            </tr>
                          ) : null}
                          <tr>
                            <th scope="row">Board basis</th>
                            {entries.map(({ hotel, rates }) => (
                              <td key={hotel.id}>{rates[0]?.mealType || 'Not supplied'}</td>
                            ))}
                          </tr>
                          <tr>
                            <th scope="row">Cancellation</th>
                            {entries.map(({ hotel, rates }) => (
                              <td key={hotel.id}>
                                {rates[0]
                                  ? rates[0].refundable
                                    ? 'Refundable'
                                    : 'Non-refundable'
                                  : 'Check terms'}
                              </td>
                            ))}
                          </tr>
                        </>
                      ) : null}
                      <tr>
                        <th scope="row">Facilities</th>
                        {entries.map(({ hotel }) => (
                          <td key={hotel.id}>
                            {hotel.facilities.length
                              ? hotel.facilities.join(' · ')
                              : 'Not supplied'}
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </div>
              </DialogContent>
            </Dialog>
          ) : null}
          {entries.length ? (
            <button className={styles.clear} type="button" onClick={() => setSelection([])}>
              Clear comparison
            </button>
          ) : null}
          {entries.length === 1 ? (
            <span className={styles.hint} role="status">
              Choose one more hotel to compare.
            </span>
          ) : null}
          {entries.length === comparisonLimit ? (
            <span className={styles.hint} role="status">
              Remove a hotel to compare another.
            </span>
          ) : null}
        </div>
      ) : null}
      {entries.length ? (
        <div className={styles.selected} lang="en">
          {entries.map((item) => (
            <button
              type="button"
              key={item.hotel.id}
              onClick={() => toggle(item)}
              aria-label={`Remove ${item.hotel.name} from comparison`}
            >
              {item.hotel.name}
              <X size={14} aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : null}
      {results.map((result, index) => {
        const selected = entries.some(({ hotel }) => hotel.id === result.hotel.id);
        return (
          <HotelCard
            key={result.hotel.id}
            result={result}
            search={search}
            previewStay={previewStay}
            priority={index === 0}
            saved={saved.ids.includes(result.hotel.id)}
            saving={saved.pending}
            onToggleSave={() => saved.toggle(result.hotel.id)}
            comparison={{
              selected,
              disabled: !selected && entries.length >= comparisonLimit,
              toggle: () => toggle(result),
            }}
          />
        );
      })}
    </>
  );
}
