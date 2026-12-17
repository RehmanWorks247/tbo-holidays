import type { useMapPrices } from '../queries/use-map-prices';
import styles from './hotel-results-map.module.css';

export function MapPriceCheck({
  prices,
  hotelIds,
}: {
  prices: ReturnType<typeof useMapPrices>;
  hotelIds: string[];
}) {
  if (!prices.enabled || !hotelIds.length) return null;
  const { nationality, check, pending, error, priced, checked, availableCurrency } = prices;
  if (checked && priced.length) return null;
  const label = 'Check prices in this area';
  return (
    <div className={styles.priceCheck}>
      {pending ? (
        <span role="status">Checking hotel prices…</span>
      ) : checked ? (
        <span role="status">No rates for these pins. Try another area.</span>
      ) : nationality ? (
        <>
          {error && !availableCurrency && <span role="alert">Couldn’t check hotel prices. </span>}
          <button type="button" onClick={() => check(hotelIds, nationality)}>
            {availableCurrency
              ? 'Check prices in ' + availableCurrency
              : error
                ? 'Try again'
                : label}
          </button>
        </>
      ) : null}
    </div>
  );
}
