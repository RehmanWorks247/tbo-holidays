'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { MockHotelSearchRequest } from '@hotel/contracts';
import { ChevronDown, MapPin, Minus, Moon, Plus, Search, Users, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type Ref, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import type { z } from 'zod';

import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { publicEnvironment } from '@/config/env';
import {
  type HolidaySearchDraft,
  initialHolidaySearchDraft,
  packageEnquiryTarget,
} from '@/features/holidays/holiday-search-draft';
import { DateRangePicker } from '@/features/hotel-search/components/date-range-picker';
import { HotelDestinationPicker } from '@/features/hotel-search/components/hotel-destination-picker';
import styles from '@/features/hotel-search/components/hotel-search-form.module.css';
import searchStyles from '@/features/hotel-search/components/preview-search-form.module.css';
import { useHotelDestinations } from '@/features/hotel-search/queries/use-hotel-destinations';
import { createHotelSearchFormSchema } from '@/features/hotel-search/schemas/hotel-search.schema';
import { hotelSearchHref, searchStayOnly } from '@/features/hotel-search/utils/search-params';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { useSiteMessages } from '@/providers/use-site-messages';

export type HotelTabDraft = Pick<
  HolidaySearchDraft,
  | 'destination'
  | 'destinationLabel'
  | 'destinationCountryCode'
  | 'destinationRegion'
  | 'hotelId'
  | 'hotelName'
  | 'checkIn'
  | 'checkOut'
  | 'departureMonth'
  | 'nights'
  | 'rooms'
> & { nationality: string };

export function HotelSearchForm({
  initialSearch,
  initialLocationLabel,
  initialHotelName,
  initialCountryCode,
  initialRegion,
  initialNights = 7,
  initialDepartureMonth,
  draftRef,
  variant = 'default',
  hotelPageId,
  holidayQuery,
}: {
  initialSearch?: MockHotelSearchRequest | null;
  initialLocationLabel?: string;
  initialHotelName?: string;
  initialCountryCode?: string;
  initialRegion?: string;
  initialNights?: number;
  initialDepartureMonth?: string;
  draftRef?: Ref<() => HotelTabDraft>;
  variant?: 'default' | 'results';
  hotelPageId?: string;
  holidayQuery?: string;
}) {
  const router = useRouter();
  const { currency, hotelRateCurrency } = useSitePreferences();
  const { locale, dir, messages } = useSiteMessages();
  const copy = messages.search;
  const compactEnglish = variant === 'results' && locale.startsWith('en');
  const initialCurrency = initialSearch?.currency;
  const formId = useId();
  const [guestsOpen, setGuestsOpen] = useState(false);
  const [datesOpen, setDatesOpen] = useState(false);
  const [departureMonth, setDepartureMonth] = useState(initialDepartureMonth);
  const [requestedHotel, setRequestedHotel] = useState(
    initialSearch?.hotelId ? undefined : initialHotelName,
  );
  const locationDisplay = useRef({
    destinationLabel: initialLocationLabel,
    hotelName: initialHotelName,
    destinationCountryCode: initialCountryCode,
    destinationRegion: initialRegion,
  });
  const [preferredNights, setPreferredNights] = useState(initialNights);
  const destinations = useHotelDestinations();
  const isMock = destinations.data?.source === 'mock';
  const accountCurrency = destinations.data?.source === 'live' ? hotelRateCurrency : undefined;
  const formCurrency = accountCurrency ?? initialCurrency ?? currency;
  const schema = createHotelSearchFormSchema(isMock || requestedHotel ? 'browse' : 'live');
  const {
    getValues,
    register,
    control,
    handleSubmit,
    setValue,
    setError,
    watch,
    formState: { errors },
  } = useForm<z.input<typeof schema>, unknown, MockHotelSearchRequest>({
    resolver: zodResolver(schema),
    defaultValues: {
      destination: initialSearch?.destination ?? '',
      hotelId: initialSearch?.hotelId,
      checkIn: initialSearch?.checkIn ?? '',
      checkOut: initialSearch?.checkOut ?? '',
      nationality: initialSearch?.nationality ?? '',
      currency: formCurrency,
      rooms: initialSearch?.rooms ?? [{ adults: 2, childrenAges: [] }],
    },
  });
  useEffect(() => {
    setValue('currency', formCurrency, { shouldValidate: false });
  }, [formCurrency, setValue]);
  const { fields, append, remove } = useFieldArray({ control, name: 'rooms' });
  const checkIn = watch('checkIn') ?? '';
  const checkOut = watch('checkOut') ?? '';
  const rooms = watch('rooms') ?? [];
  const searchCurrency = watch('currency');
  const adults = rooms.reduce((total, room) => total + room.adults, 0);
  const children = rooms.reduce((total, room) => total + room.childrenAges.length, 0);
  const guestsLabel = compactEnglish
    ? `${rooms.length} ${rooms.length === 1 ? 'Room' : 'Rooms'} / ${children ? adults + children + ' Guests' : adults + (adults === 1 ? ' Adult' : ' Adults')}`
    : copy.guestSummary(adults, children, rooms.length);
  const nights =
    checkIn && checkOut
      ? Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000)
      : preferredNights;
  function readDraft(): HotelTabDraft {
    const fields = getValues();
    const city = destinations.data?.destinations.find((item) => item.id === fields.destination);
    return {
      destination: fields.destination ?? '',
      hotelId: fields.hotelId,
      destinationLabel: locationDisplay.current.destinationLabel || city?.name,
      destinationCountryCode: locationDisplay.current.destinationCountryCode ?? city?.countryCode,
      destinationRegion: locationDisplay.current.destinationRegion,
      hotelName: locationDisplay.current.hotelName,
      checkIn: fields.checkIn ?? '',
      checkOut: fields.checkOut ?? '',
      departureMonth,
      rooms: fields.rooms ?? [{ adults: 2, childrenAges: [] }],
      nights,
      nationality: fields.nationality ?? '',
    };
  }
  useImperativeHandle(draftRef, () => readDraft);

  return (
    <form
      id={formId}
      className={`${styles.form} ${variant === 'results' ? styles.resultsForm + ' ' + searchStyles.holidaySurface : ''}`}
      lang={locale}
      dir={dir}
      noValidate
      aria-label={copy.formLabel}
      onSubmit={handleSubmit(
        (request) => {
          if (departureMonth && !request.checkIn) {
            setDatesOpen(true);
            return;
          }
          if (requestedHotel) {
            const target = packageEnquiryTarget(
              { ...initialHolidaySearchDraft(), ...readDraft() },
              new Date().toISOString().slice(0, 10),
            );
            if ('href' in target && target.href) router.push(target.href);
            else setError('destination', { message: target.error });
            return;
          }
          const stay = searchStayOnly(request);
          const filters = { ...initialSearch?.filters };
          if (initialSearch && initialSearch.currency !== stay.currency) {
            delete filters.minPrice;
            delete filters.maxPrice;
          }
          const choices = { filters, sort: initialSearch?.sort };
          const defaultRooms =
            stay.rooms?.length === 1 &&
            stay.rooms[0]?.adults === 2 &&
            stay.rooms[0].childrenAges.length === 0;
          if (
            isMock &&
            !stay.destination &&
            !stay.checkIn &&
            !stay.checkOut &&
            !stay.nationality &&
            defaultRooms
          ) {
            router.push(
              stay.currency === currency && !Object.keys(filters).length && !choices.sort
                ? '/hotels'
                : hotelSearchHref({ currency: stay.currency, ...choices }),
            );
          } else {
            const href = hotelSearchHref({ ...stay, ...choices }, hotelPageId);
            router.push(
              holidayQuery && hotelPageId && stay.hotelId === hotelPageId
                ? href + '&' + new URLSearchParams({ fromHolidays: holidayQuery })
                : href,
            );
          }
        },
        (invalidFields) => {
          if (invalidFields.rooms || invalidFields.nationality || invalidFields.currency) {
            setGuestsOpen(true);
          }
        },
      )}
    >
      <input type="hidden" {...register('currency')} />
      <div className={styles.searchRow}>
        <div className={styles.destination}>
          <MapPin size={22} strokeWidth={1.8} aria-hidden="true" />
          <div className={styles.destinationText}>
            <label htmlFor={`${formId}-destination`}>
              {compactEnglish ? 'Destination or hotel name' : copy.destination}
            </label>
            <Controller
              control={control}
              name="destination"
              render={({ field }) => (
                <HotelDestinationPicker
                  id={`${formId}-destination`}
                  allowAnyDestination={variant === 'results'}
                  placeholder={compactEnglish ? 'Any destination' : undefined}
                  departureDate={checkIn}
                  inputRef={field.ref}
                  value={{
                    destination: field.value ?? '',
                    hotelId: watch('hotelId'),
                    hotelName: requestedHotel,
                  }}
                  initialLabel={
                    field.value === initialSearch?.destination && initialLocationLabel
                      ? [initialHotelName, initialLocationLabel].filter(Boolean).join(', ')
                      : destinations.data?.destinations.find((item) => item.id === field.value)
                          ?.name
                  }
                  onResolve={(selection) => {
                    if (selection.hotelId && selection.hotelId === getValues('hotelId')) {
                      setValue('destination', selection.destination);
                    }
                    locationDisplay.current = {
                      destinationLabel: selection.cityName,
                      hotelName: selection.hotelName ?? locationDisplay.current.hotelName,
                      destinationCountryCode:
                        selection.countryCode ?? locationDisplay.current.destinationCountryCode,
                      destinationRegion:
                        selection.region ?? locationDisplay.current.destinationRegion,
                    };
                  }}
                  onChange={(selection) => {
                    setRequestedHotel(selection.hotelId ? undefined : selection.hotelName);
                    locationDisplay.current = {
                      destinationLabel: selection.cityName,
                      hotelName: selection.hotelName,
                      destinationCountryCode: selection.countryCode,
                      destinationRegion: selection.region,
                    };
                    field.onChange(selection.destination);
                    setValue('hotelId', selection.hotelId);
                  }}
                  onBlur={field.onBlur}
                  invalid={Boolean(errors.destination)}
                  errorId={`${formId}-destination-error`}
                />
              )}
            />
          </div>
        </div>

        <DateRangePicker
          open={datesOpen}
          onOpenChange={setDatesOpen}
          preferredMonth={departureMonth}
          checkIn={checkIn}
          checkOut={checkOut}
          invalid={Boolean(errors.checkIn || errors.checkOut)}
          errorId={`${formId}-dates-error`}
          compact={variant === 'results'}
          nights={nights}
          onChange={(from, to) => {
            setDepartureMonth(undefined);
            setValue('checkIn', from, { shouldValidate: false });
            setValue('checkOut', to, { shouldValidate: true });
          }}
        />
        {variant === 'results' ? (
          <label className={styles.durationField}>
            <span className={styles.fieldLabel} lang="en">
              How long
            </span>
            <Moon size={19} aria-hidden="true" />
            <select
              aria-label="Length of stay"
              value={Number.isFinite(nights) && nights > 0 ? nights : 7}
              onChange={(event) => {
                const duration = Number(event.target.value);
                setPreferredNights(duration);
                if (!checkIn) return;
                setValue(
                  'checkOut',
                  new Date(Date.parse(checkIn) + duration * 86_400_000).toISOString().slice(0, 10),
                  { shouldValidate: true },
                );
              }}
            >
              {Array.from({ length: publicEnvironment.maxStayNights }, (_, index) => index + 1).map(
                (count) => (
                  <option key={count} value={count}>
                    {count} {count === 1 ? 'night' : 'nights'}
                  </option>
                ),
              )}
            </select>
          </label>
        ) : null}

        <div className={styles.guestField}>
          <Popover open={guestsOpen} onOpenChange={setGuestsOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={styles.fieldButton}
                aria-label={
                  compactEnglish
                    ? 'Rooms, ' + copy.guestSummary(adults, children, rooms.length)
                    : undefined
                }
                data-invalid={Boolean(errors.rooms || errors.nationality)}
                aria-describedby={
                  errors.rooms || errors.nationality ? `${formId}-guests-error` : undefined
                }
              >
                <Users size={22} strokeWidth={1.8} aria-hidden="true" />
                <span className={styles.fieldText}>
                  <span className={styles.fieldLabel}>
                    {compactEnglish ? 'Rooms' : copy.roomsAndGuests}
                  </span>
                  <span className={styles.fieldValue}>{guestsLabel}</span>
                </span>
                <ChevronDown className={styles.chevron} size={17} aria-hidden="true" />
              </button>
            </PopoverTrigger>

            <PopoverContent
              align="end"
              sideOffset={10}
              aria-label={copy.roomsAndGuests}
              lang={locale}
              dir={dir}
              className={`${styles.popover} ${styles.guestsPopover}`}
            >
              <div className={styles.popoverHeading}>
                <strong>{copy.guestsTitle}</strong>
                <PopoverClose asChild>
                  <button
                    type="button"
                    className={styles.closeButton}
                    aria-label={copy.closeGuests}
                  >
                    <X size={20} aria-hidden="true" />
                  </button>
                </PopoverClose>
              </div>
              {fields.map((field, index) => {
                const room = rooms[index];
                if (!room) return null;
                return (
                  <fieldset key={field.id} className={styles.room}>
                    <legend>{copy.room(index + 1)}</legend>
                    {fields.length > 1 ? (
                      <button
                        type="button"
                        className={styles.removeRoom}
                        onClick={() => remove(index)}
                        aria-label={copy.removeRoom(index + 1)}
                      >
                        {copy.remove}
                      </button>
                    ) : null}
                    <div className={styles.occupancyRow}>
                      <span>
                        {copy.adults} <small>{copy.adultAges}</small>
                      </span>
                      <div
                        className={styles.stepper}
                        role="group"
                        aria-label={copy.adultsInRoom(index + 1)}
                      >
                        <button
                          type="button"
                          disabled={room.adults <= 1}
                          aria-label={copy.removeAdult(index + 1)}
                          onClick={() =>
                            setValue(`rooms.${index}.adults`, room.adults - 1, {
                              shouldValidate: true,
                            })
                          }
                        >
                          <Minus size={17} aria-hidden="true" />
                        </button>
                        <output aria-live="polite">{room.adults}</output>
                        <button
                          type="button"
                          disabled={room.adults >= 4}
                          aria-label={copy.addAdult(index + 1)}
                          onClick={() =>
                            setValue(`rooms.${index}.adults`, room.adults + 1, {
                              shouldValidate: true,
                            })
                          }
                        >
                          <Plus size={17} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <div className={styles.occupancyRow}>
                      <span>
                        {copy.children} <small>{copy.childAges}</small>
                      </span>
                      <div
                        className={styles.stepper}
                        role="group"
                        aria-label={copy.childrenInRoom(index + 1)}
                      >
                        <button
                          type="button"
                          disabled={room.childrenAges.length === 0}
                          aria-label={copy.removeChild(index + 1)}
                          onClick={() =>
                            setValue(
                              `rooms.${index}.childrenAges`,
                              room.childrenAges.slice(0, -1),
                              { shouldValidate: true },
                            )
                          }
                        >
                          <Minus size={17} aria-hidden="true" />
                        </button>
                        <output aria-live="polite">{room.childrenAges.length}</output>
                        <button
                          type="button"
                          disabled={room.childrenAges.length >= 2}
                          aria-label={copy.addChild(index + 1)}
                          onClick={() =>
                            setValue(
                              `rooms.${index}.childrenAges`,
                              [...room.childrenAges, Number.NaN],
                              { shouldValidate: false },
                            )
                          }
                        >
                          <Plus size={17} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    {room.childrenAges.length > 0 ? (
                      <Controller
                        control={control}
                        name={`rooms.${index}.childrenAges`}
                        render={({ field: ageField }) => (
                          <div className={styles.childAges}>
                            {(ageField.value ?? []).map((age, childIndex) => (
                              <label key={`${field.id}-${childIndex}`}>
                                {copy.childAge(childIndex + 1)}
                                <select
                                  ref={childIndex === 0 ? ageField.ref : undefined}
                                  value={Number.isFinite(age) ? age : ''}
                                  onBlur={ageField.onBlur}
                                  aria-invalid={Boolean(errors.rooms?.[index]?.childrenAges)}
                                  aria-describedby={
                                    errors.rooms?.[index]?.childrenAges
                                      ? `${formId}-ages-${index}`
                                      : undefined
                                  }
                                  onChange={(event) =>
                                    ageField.onChange(
                                      (ageField.value ?? []).map((existingAge, ageIndex) =>
                                        ageIndex === childIndex
                                          ? Number(event.target.value)
                                          : existingAge,
                                      ),
                                    )
                                  }
                                >
                                  <option value="" disabled>
                                    {copy.selectAge}
                                  </option>
                                  {Array.from({ length: 18 }, (_, childAge) => (
                                    <option key={childAge} value={childAge}>
                                      {childAge === 0 ? copy.underOne : childAge}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ))}
                          </div>
                        )}
                      />
                    ) : null}
                    {errors.rooms?.[index]?.childrenAges ? (
                      <p id={`${formId}-ages-${index}`} className={styles.error}>
                        {copy.childAgeError}
                      </p>
                    ) : null}
                  </fieldset>
                );
              })}
              <button
                type="button"
                className={styles.addRoom}
                disabled={fields.length >= 4}
                onClick={() => append({ adults: 2, childrenAges: [] })}
              >
                <Plus size={16} aria-hidden="true" /> {copy.addRoom}
              </button>
              <div className={styles.preferences}>
                <label htmlFor={`${formId}-nationality`}>
                  {copy.nationality}
                  <input
                    id={`${formId}-nationality`}
                    form={formId}
                    placeholder={copy.nationalityPlaceholder}
                    maxLength={2}
                    autoComplete="country"
                    {...register('nationality', {
                      setValueAs: (value: string) => value.toUpperCase(),
                    })}
                    aria-invalid={Boolean(errors.nationality)}
                    aria-describedby={
                      errors.nationality
                        ? `${formId}-nationality-error`
                        : `${formId}-nationality-help`
                    }
                  />
                </label>
                <label htmlFor={`${formId}-currency`}>
                  {copy.currency}
                  <output id={`${formId}-currency`} dir="ltr">
                    {searchCurrency}
                  </output>
                </label>
              </div>
              <p id={`${formId}-nationality-help`} className={styles.hint}>
                {copy.nationalityHelp}
              </p>
              {errors.nationality ? (
                <p id={`${formId}-nationality-error`} className={styles.error}>
                  {copy.nationalityError}
                </p>
              ) : null}
              <PopoverClose asChild>
                <button type="button" className={styles.doneButton}>
                  {copy.done}
                </button>
              </PopoverClose>
            </PopoverContent>
          </Popover>
        </div>

        <button
          type="submit"
          className={styles.searchButton}
          aria-label={requestedHotel ? 'Enquire about this hotel' : copy.searchHotels}
          disabled={destinations.isPending}
          aria-busy={destinations.isPending}
        >
          <Search size={21} strokeWidth={2.5} aria-hidden="true" />
          {requestedHotel ? 'Enquire about this hotel' : copy.search}
        </button>
      </div>
      {Object.keys(errors).length > 0 ? (
        <div className={styles.errors} role="alert">
          {errors.destination ? (
            <p id={`${formId}-destination-error`} lang={isMock ? locale : 'en'}>
              {isMock ? copy.destinationError : 'Enter a country, city or hotel name.'}
            </p>
          ) : null}
          {errors.checkIn || errors.checkOut ? (
            <p id={`${formId}-dates-error`}>{copy.datesError}</p>
          ) : null}
          {errors.nationality || errors.rooms || errors.currency ? (
            <p id={`${formId}-guests-error`}>{copy.guestsError}</p>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
