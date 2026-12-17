'use client';

import { RequestError } from '@/components/shared/request-error';
import { SampleHolidayResults } from '@/features/hotel-search/components/preview-hotel-results';
import { TravelSearch } from '@/features/hotel-search/components/travel-search';
import { useHotelDestinations } from '@/features/hotel-search/queries/use-hotel-destinations';
import { useShoppingParams } from '@/lib/use-shopping-params';

import { HolidayHotelResults } from './holiday-hotel-results';
import styles from './holiday-results.module.css';
import { readHolidayResults, sampleStayForDraft } from './holiday-search-draft';

export function HolidayResults({ today }: { today: string }) {
  const params = useShoppingParams();
  const { draft, sort, page, invalid } = readHolidayResults(params);
  const directory = useHotelDestinations();
  const source = directory.data?.source;
  const expired =
    Boolean(draft.checkIn && draft.checkIn < today) ||
    Boolean(draft.departureMonth && draft.departureMonth < today.slice(0, 7));
  const sample =
    source === 'mock' && !invalid && !expired ? sampleStayForDraft(draft, today) : undefined;
  return (
    <div className={styles.page} data-hotel-results lang="en">
      {params.get('chooseHotel') === '1' && (
        <div className={styles.linkNotice} role="status">
          <strong>Choose your hotel</strong>
          <p>
            This link uses another site’s hotel reference. Choose a hotel from our catalogue to
            continue with your travel details.
          </p>
        </div>
      )}
      <section className={styles.searchBand} aria-label="Refine your holiday">
        <div className={styles.inner}>
          <TravelSearch
            key={JSON.stringify(draft)}
            initialProduct="flights-and-hotels"
            initialDraft={draft}
          />
        </div>
      </section>
      {invalid || expired ? (
        <div className={styles.message} role="alert">
          <h1>Check your holiday search</h1>
          <p>
            {expired
              ? 'Choose a future departure and search again.'
              : 'Some details in this link could not be read. Check your choices above and search again.'}
          </p>
        </div>
      ) : sample ? (
        <SampleHolidayResults stay={sample} draft={draft} sort={sort} />
      ) : source ? (
        <HolidayHotelResults
          key={JSON.stringify(draft)}
          draft={draft}
          today={today}
          sort={sort}
          page={page}
          source={source}
        />
      ) : (
        <div className={styles.message}>
          <h1>Holiday results</h1>
          {directory.error ? (
            <>
              <RequestError context="hotel-search" error={directory.error} />
              <button type="button" onClick={() => void directory.refetch()}>
                Try again
              </button>
            </>
          ) : (
            <p role="status">Finding your holiday options…</p>
          )}
        </div>
      )}
    </div>
  );
}
