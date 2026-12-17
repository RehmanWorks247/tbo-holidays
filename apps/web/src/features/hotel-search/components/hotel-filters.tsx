'use client';

import type {
  HotelResultsFilters,
  HotelSearchMetadata,
  HotelSearchRequest,
} from '@hotel/contracts';
import {
  BadgePercent,
  BedDouble,
  Building2,
  ChevronDown,
  CircleDollarSign,
  MapPin,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  ThumbsUp,
  TrendingUp,
  Umbrella,
  Utensils,
  Waves,
} from 'lucide-react';
import { type ReactNode, useMemo } from 'react';

import { boardLabel } from '@/features/hotel-details/utils/board-label';
import { usePageMessages } from '@/providers/use-page-messages';

import type { MapAreaResults } from '../utils/hotel-map';
import { mapFacetCounts } from '../utils/map-facets';
import styles from './hotel-filters.module.css';

type Facets = HotelSearchMetadata['facets'];
type ListFilter = 'facilities' | 'roomAmenities' | 'mealTypes' | 'propertyTypes' | 'neighbourhoods';

export function MapPriceToggle({
  perPerson,
  onChange,
}: {
  perPerson: boolean;
  onChange: (perPerson: boolean) => void;
}) {
  return (
    <button
      type="button"
      className={styles.mapPrice}
      role="switch"
      aria-label="Show total price"
      aria-checked={!perPerson}
      onClick={() => onChange(!perPerson)}
    >
      <span>Price per person</span>
      <span className={styles.track} aria-hidden="true" />
      <span>Total price</span>
    </button>
  );
}

function Section({
  title,
  children,
  icon,
  open = true,
  titleLang = 'en',
}: {
  title: string;
  children: ReactNode;
  icon?: ReactNode;
  open?: boolean;
  titleLang?: string;
}) {
  return (
    <details className={styles.section} open={open}>
      <summary lang={titleLang}>
        <span className={styles.sectionTitle}>
          {icon}
          {title}
        </span>
        <ChevronDown className={styles.chevron} size={18} aria-hidden="true" />
      </summary>
      <div className={styles.sectionBody}>{children}</div>
    </details>
  );
}

export { Section as HotelFilterSection };

function FilterOption({
  id,
  checked,
  onChange,
  children,
  count,
  radio,
  name,
}: {
  id: string;
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
  count?: number | string;
  radio?: boolean;
  name?: string;
}) {
  return (
    <label className={styles.option} htmlFor={id}>
      <input
        id={id}
        type={radio ? 'radio' : 'checkbox'}
        name={name}
        checked={checked}
        onChange={onChange}
      />
      <span className={styles.optionText}>{children}</span>
      {count !== undefined ? <span className={styles.count}>{count}</span> : null}
    </label>
  );
}

function optionsWithSelection(
  options: { value: string; count: number }[] = [],
  selected: string[] = [],
) {
  return [
    ...options,
    ...selected
      .filter((item) => !options.some((option) => option.value === item))
      .map((value) => ({ value, count: 0 })),
  ];
}

export function HotelFilters({
  value: filters,
  onChange,
  facets: availableFacets,
  variant = 'list',
  mapArea,
  mapPrices = false,
  currency = 'USD',
  onReset,
  idPrefix = 'hotel-filters',
  sampleStay = false,
  allDestinations = false,
  source = 'live',
}: {
  value: HotelResultsFilters;
  onChange: (filters: HotelResultsFilters) => void;
  facets?: Facets;
  variant?: 'list' | 'map' | 'catalog-map';
  mapArea?: MapAreaResults;
  mapPrices?: boolean;
  currency?: HotelSearchRequest['currency'];
  onReset?: () => void;
  idPrefix?: string;
  sampleStay?: boolean;
  allDestinations?: boolean;
  source?: 'live' | 'mock';
}) {
  const {
    messages: { results: messages },
    locale,
    t,
  } = usePageMessages();
  const catalog = variant === 'catalog-map';
  const map = variant !== 'list';
  const facets = catalog ? undefined : availableFacets;
  const areaCounts = useMemo(
    () => (map && mapArea ? mapFacetCounts(mapArea) : undefined),
    [map, mapArea],
  );
  const starCounts = map
    ? areaCounts?.starRatings
    : facets && Object.fromEntries(facets.starRatings.map(({ value, count }) => [value, count]));
  const value: HotelResultsFilters = catalog
    ? {
        name: filters.name,
        starRatings: filters.starRatings,
        ...(mapPrices ? { priceBasis: filters.priceBasis } : {}),
      }
    : filters;
  const popularStars = [4, 5].filter(
    (rating) =>
      catalog ||
      value.starRatings?.includes(rating) ||
      facets?.starRatings.some((option) => option.value === rating && option.count > 0),
  );
  const popularMeal = facets?.mealTypes.find(
    (option) => option.count > 0 && /all[\s_-]*inclusive/i.test(option.value),
  );
  const popularFacility = facets?.facilities.find(
    (option) => option.count > 0 && /beach/i.test(option.value),
  );
  const popularReview =
    value.minReviewScore === 8 ||
    facets?.reviewScores.some((option) => option.value === 8 && option.count > 0);
  const hasReviews =
    value.minReviewScore !== undefined || facets?.reviewScores.some((option) => option.count > 0);
  const hasPopular = popularStars.length > 0 || popularMeal || popularFacility || popularReview;
  const hasOptions = (key: ListFilter) => Boolean(facets?.[key]?.length || value[key]?.length);
  const hasBeachDistances =
    !catalog &&
    (source === 'mock' || Boolean(facets?.beachDistances?.some((item) => item.count > 0)));
  const perTraveller = value.priceBasis === 'per-traveller';
  const maximumFacet = perTraveller ? facets?.maxAveragePerTraveller : facets?.maxPrice;
  const maximumBudget = Math.max(
    maximumFacet ?? 500_000,
    value.maxPrice ?? 0,
    value.minPrice ?? 0,
    100,
  );
  const sliderMaximum = Math.ceil(maximumBudget / 100) * 100;
  const currencySymbol =
    new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value ?? currency;
  const formatBudget = (amount: number) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 }).format(
      amount / 100,
    );
  function toggleList(key: ListFilter, item: string) {
    const selected = value[key] ?? [];
    const next = selected.includes(item)
      ? selected.filter((entry) => entry !== item)
      : [...selected, item];
    onChange({ ...value, [key]: next.length ? next : undefined });
  }

  function toggleStar(rating: number) {
    const selected = value.starRatings ?? [];
    const next = selected.includes(rating)
      ? selected.filter((star) => star !== rating)
      : [...selected, rating];
    onChange({ ...value, starRatings: next.length ? next : undefined });
  }

  function changeBudget(key: 'minPrice' | 'maxPrice', input: string) {
    if (input === '') {
      onChange({ ...value, [key]: undefined });
      return;
    }
    const parsed = Math.round(Number(input) * 100);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 2_000_000_000) return;
    const next = { ...value, [key]: parsed };
    if (key === 'minPrice' && next.maxPrice !== undefined && parsed > next.maxPrice)
      next.maxPrice = parsed;
    if (key === 'maxPrice' && next.minPrice !== undefined && parsed < next.minPrice)
      next.minPrice = parsed;
    onChange(next);
  }

  function listOptions(key: ListFilter) {
    const counts = key === 'mealTypes' || key === 'neighbourhoods' ? areaCounts?.[key] : undefined;
    return optionsWithSelection(facets?.[key], value[key]).map((option, index) => (
      <FilterOption
        key={option.value}
        id={`${idPrefix}-${key}-${index}`}
        checked={value[key]?.includes(option.value) ?? false}
        onChange={() => toggleList(key, option.value)}
        count={map ? counts && (counts.get(option.value) ?? 0) : option.count}
      >
        <span lang="und" dir="auto">
          {key === 'mealTypes' ? boardLabel(option.value) : option.value}
        </span>
      </FilterOption>
    ));
  }

  const offers =
    facets?.transfersCount ||
    facets?.specialOfferCount ||
    value.transfersIncluded ||
    value.specialOffers ? (
      <Section
        title={map ? 'Offers' : 'Rate extras'}
        icon={
          map ? (
            <BadgePercent size={16} aria-hidden="true" />
          ) : (
            <Sparkles size={19} aria-hidden="true" />
          )
        }
      >
        {facets?.transfersCount || value.transfersIncluded ? (
          <FilterOption
            id={`${idPrefix}-transfers`}
            checked={Boolean(value.transfersIncluded)}
            onChange={() =>
              onChange({
                ...value,
                transfersIncluded: value.transfersIncluded ? undefined : true,
              })
            }
            count={map ? undefined : facets?.transfersCount}
          >
            Transfers included
          </FilterOption>
        ) : null}
        {facets?.specialOfferCount || value.specialOffers ? (
          <FilterOption
            id={`${idPrefix}-offers`}
            checked={Boolean(value.specialOffers)}
            onChange={() =>
              onChange({ ...value, specialOffers: value.specialOffers ? undefined : true })
            }
            count={map ? undefined : facets?.specialOfferCount}
          >
            Special offers
          </FilterOption>
        ) : null}
      </Section>
    ) : null;
  const budget = !catalog && (
    <Section title="Your budget" icon={<CircleDollarSign size={19} aria-hidden="true" />}>
      <p className={styles.hint}>
        {perTraveller
          ? 'Average stay price across all adults and children'
          : sampleStay
            ? 'Sample stay total'
            : 'Total price for your whole stay'}{' '}
        ({currency})
      </p>
      <div className={styles.budgetInputs}>
        <label htmlFor={`${idPrefix}-min-price`}>
          Min price
          <div>
            <span>{currencySymbol}</span>
            <input
              id={`${idPrefix}-min-price`}
              type="number"
              inputMode="decimal"
              min="0"
              max="20000000"
              step="0.01"
              value={value.minPrice === undefined ? '' : value.minPrice / 100}
              placeholder="0"
              onChange={(event) => changeBudget('minPrice', event.target.value)}
            />
          </div>
        </label>
        <span className={styles.budgetSeparator}>–</span>
        <label htmlFor={`${idPrefix}-max-price`}>
          Max price
          <div>
            <span>{currencySymbol}</span>
            <input
              id={`${idPrefix}-max-price`}
              type="number"
              inputMode="decimal"
              min="0"
              max="20000000"
              step="0.01"
              value={value.maxPrice === undefined ? '' : value.maxPrice / 100}
              placeholder={String(Math.ceil((maximumFacet ?? 500_000) / 100))}
              onChange={(event) => changeBudget('maxPrice', event.target.value)}
            />
          </div>
        </label>
      </div>
      <input
        className={styles.budgetRange}
        type="range"
        min="0"
        max={sliderMaximum}
        step="100"
        value={value.maxPrice ?? sliderMaximum}
        aria-label={`Maximum ${perTraveller ? 'average price per traveller' : 'total stay price'} in ${currency}`}
        aria-valuetext={formatBudget(value.maxPrice ?? sliderMaximum)}
        onChange={(event) => changeBudget('maxPrice', String(Number(event.target.value) / 100))}
      />
      <div className={styles.rangeLabels}>
        <span>{formatBudget(0)}</span>
        <span>{formatBudget(sliderMaximum)}</span>
      </div>
    </Section>
  );
  const reset = onReset ?? (() => onChange({}));

  return (
    <aside
      aria-label={messages.filterHotels}
      className={map ? `${styles.filters} ${styles.mapFilters}` : styles.filters}
    >
      {!map && (
        <div className={styles.heading} lang="en">
          <h2>
            <SlidersHorizontal size={16} aria-hidden="true" />
            Filter your results
          </h2>
          <button type="button" onClick={reset}>
            Reset all
          </button>
        </div>
      )}
      <div className={map ? styles.mapStack : undefined} lang="en">
        {(catalog ? mapPrices : facets?.maxAveragePerTraveller !== undefined || perTraveller) ? (
          map ? (
            <MapPriceToggle
              perPerson={perTraveller}
              onChange={(perPerson) =>
                onChange({
                  ...value,
                  priceBasis: perPerson ? 'per-traveller' : catalog ? 'stay' : undefined,
                })
              }
            />
          ) : (
            <div className={styles.budgetBasis} role="group" aria-label="Budget basis">
              <button
                type="button"
                aria-pressed={!perTraveller}
                onClick={() => onChange({ ...value, priceBasis: undefined })}
              >
                Whole stay
              </button>
              <button
                type="button"
                aria-pressed={perTraveller}
                onClick={() => onChange({ ...value, priceBasis: 'per-traveller' })}
              >
                Per traveller
              </button>
            </div>
          )
        ) : null}
        {hasPopular ? (
          <Section
            title="Popular filters"
            icon={
              map ? (
                <TrendingUp size={16} aria-hidden="true" />
              ) : (
                <Sparkles size={19} aria-hidden="true" />
              )
            }
          >
            <div className={styles.popularFilters}>
              {popularStars.map((rating) => (
                <button
                  key={rating}
                  type="button"
                  aria-pressed={value.starRatings?.includes(rating) ?? false}
                  onClick={() => toggleStar(rating)}
                >
                  {rating}-star hotel
                </button>
              ))}
              {popularReview ? (
                <button
                  type="button"
                  aria-pressed={value.minReviewScore === 8}
                  onClick={() =>
                    onChange({
                      ...value,
                      minReviewScore: value.minReviewScore === 8 ? undefined : 8,
                    })
                  }
                >
                  8+ guest rating
                </button>
              ) : null}
              {popularMeal ? (
                <button
                  type="button"
                  aria-pressed={value.mealTypes?.includes(popularMeal.value) ?? false}
                  onClick={() => toggleList('mealTypes', popularMeal.value)}
                >
                  {boardLabel(popularMeal.value)}
                </button>
              ) : null}
              {popularFacility ? (
                <button
                  type="button"
                  aria-pressed={value.facilities?.includes(popularFacility.value) ?? false}
                  onClick={() => toggleList('facilities', popularFacility.value)}
                >
                  {popularFacility.value}
                </button>
              ) : null}
            </div>
          </Section>
        ) : null}
        {map ? offers : budget}
        {hasOptions('mealTypes') ? (
          <Section title="Board basis" icon={<Utensils size={19} aria-hidden="true" />}>
            {listOptions('mealTypes')}
          </Section>
        ) : null}
        <Section
          title={messages.starRating}
          titleLang={locale}
          icon={<Star size={19} aria-hidden="true" fill={map ? 'currentColor' : 'none'} />}
        >
          {[5, 4, 3, 2, 1].map((rating) => (
            <FilterOption
              key={rating}
              id={`${idPrefix}-stars-${rating}`}
              checked={value.starRatings?.includes(rating) ?? false}
              count={
                starCounts &&
                (map && (starCounts[rating] ?? 0) > 500 ? '500+' : (starCounts[rating] ?? 0))
              }
              onChange={() => toggleStar(rating)}
            >
              {map ? (
                `${rating}-star hotel`
              ) : (
                <span
                  className={styles.starOption}
                  aria-label={t(messages.stars, { count: rating })}
                >
                  <span>{rating}</span>
                  <span className={styles.stars} aria-hidden="true">
                    {Array.from({ length: rating }, (_, index) => (
                      <Star key={index} size={14} fill="currentColor" />
                    ))}
                  </span>
                </span>
              )}
            </FilterOption>
          ))}
        </Section>
        {map && budget}
        {hasReviews ? (
          <Section title="Guest rating" icon={<ThumbsUp size={19} aria-hidden="true" />}>
            <FilterOption
              id={`${idPrefix}-reviews-any`}
              radio
              name={`${idPrefix}-review`}
              checked={value.minReviewScore === undefined}
              onChange={() => onChange({ ...value, minReviewScore: undefined })}
            >
              Any guest rating
            </FilterOption>
            {[
              { score: 9, label: 'Exceptional' },
              { score: 8, label: 'Excellent' },
              { score: 7, label: 'Very good' },
              { score: 6, label: 'Good' },
            ]
              .filter(
                ({ score }) =>
                  value.minReviewScore === score ||
                  facets?.reviewScores.some((option) => option.value === score && option.count > 0),
              )
              .map(({ score, label }) => (
                <FilterOption
                  key={score}
                  id={`${idPrefix}-reviews-${score}`}
                  radio
                  name={`${idPrefix}-review`}
                  checked={value.minReviewScore === score}
                  onChange={() => onChange({ ...value, minReviewScore: score })}
                  count={
                    map
                      ? areaCounts?.reviewScores?.[score]
                      : (facets?.reviewScores.find((item) => item.value === score)?.count ?? 0)
                  }
                >
                  <span className={styles.reviewOption}>
                    <strong>{score}+</strong>
                    {label}
                  </span>
                </FilterOption>
              ))}
          </Section>
        ) : null}
        {hasOptions('facilities') ? (
          <Section title="Hotel facilities" icon={<Waves size={19} aria-hidden="true" />}>
            {listOptions('facilities')}
          </Section>
        ) : null}
        {hasOptions('roomAmenities') ? (
          <Section title="Room amenities" icon={<BedDouble size={19} aria-hidden="true" />}>
            {listOptions('roomAmenities')}
          </Section>
        ) : null}
        {!map && offers}
        {hasOptions('propertyTypes') ? (
          <Section title="Property type" icon={<Building2 size={19} aria-hidden="true" />}>
            {listOptions('propertyTypes')}
          </Section>
        ) : null}
        {!catalog && (
          <Section title="Cancellation options" icon={<ShieldCheck size={19} aria-hidden="true" />}>
            <FilterOption
              id={`${idPrefix}-refundable`}
              checked={value.refundable === true}
              onChange={() =>
                onChange({ ...value, refundable: value.refundable === true ? undefined : true })
              }
              count={map ? undefined : facets?.refundableCount}
            >
              <span lang={locale}>{messages.refundableOnly}</span>
            </FilterOption>
          </Section>
        )}
        <Section
          title={messages.hotelName}
          titleLang={locale}
          icon={<Search size={19} aria-hidden="true" />}
        >
          <div className={styles.searchInput}>
            <Search size={17} aria-hidden="true" />
            <input
              id={`${idPrefix}-name`}
              aria-label={messages.hotelName}
              type="search"
              maxLength={100}
              placeholder="Search by hotel name"
              lang="en"
              value={value.name ?? ''}
              onChange={(event) => onChange({ ...value, name: event.target.value || undefined })}
            />
          </div>
        </Section>
        {hasOptions('neighbourhoods') ? (
          <Section
            title="Neighbourhood"
            open={false}
            icon={<MapPin size={19} aria-hidden="true" />}
          >
            {listOptions('neighbourhoods')}
          </Section>
        ) : null}
        {hasBeachDistances || value.maxBeachDistance !== undefined ? (
          <Section
            title="Distance to the beach"
            open={false}
            icon={<Umbrella size={19} aria-hidden="true" />}
          >
            <FilterOption
              id={`${idPrefix}-beach-any`}
              radio
              name={`${idPrefix}-beach`}
              checked={value.maxBeachDistance === undefined}
              onChange={() => onChange({ ...value, maxBeachDistance: undefined })}
            >
              Any distance
            </FilterOption>
            {hasBeachDistances ? (
              [
                { metres: 100, label: 'Within 100 m' },
                { metres: 500, label: 'Within 500 m' },
                { metres: 1000, label: 'Within 1 km' },
                { metres: 5000, label: 'Within 5 km' },
              ].map(({ metres, label }) => (
                <FilterOption
                  key={metres}
                  id={`${idPrefix}-beach-${metres}`}
                  radio
                  name={`${idPrefix}-beach`}
                  checked={value.maxBeachDistance === metres}
                  onChange={() => onChange({ ...value, maxBeachDistance: metres })}
                  count={
                    map
                      ? undefined
                      : facets?.beachDistances?.find((item) => item.value === metres)?.count
                  }
                >
                  {label}
                </FilterOption>
              ))
            ) : (
              <p className={styles.hint}>
                Beach distance is not supplied for these hotels. Clear this filter to see available
                stays.
              </p>
            )}
          </Section>
        ) : null}
        {map ? (
          starCounts && (
            <p className={styles.countHint}>Counts show matching hotels in the visible map area.</p>
          )
        ) : (
          <p className={styles.countHint}>
            Counts show hotels {allDestinations ? 'across all destinations' : 'in this destination'}{' '}
            before filters.
          </p>
        )}
        {map && (
          <button type="button" className={styles.mapReset} onClick={reset}>
            Reset all
          </button>
        )}
      </div>
    </aside>
  );
}
