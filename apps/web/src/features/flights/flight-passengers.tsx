'use client';

import { useAuth } from '@clerk/nextjs';
import {
  createFlightBookingSchema,
  type FlightQuoteResponse,
  type FlightTraveller,
} from '@hotel/contracts';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getIdempotencyKey } from '@/features/checkout/utils/idempotency-key';
import { requireSessionToken } from '@/services/api/api-client';
import { flightsApi } from '@/services/api/flights.api';

import { FlightError } from './flight-error';
import styles from './flights.module.css';

export function FlightPassengers({
  quote,
  canSubmit,
  onPending,
}: {
  quote: FlightQuoteResponse;
  canSubmit: boolean;
  onPending: (pending: boolean) => void;
}) {
  const { getToken, userId } = useAuth();
  const router = useRouter();
  const [error, setError] = useState('');
  const types: FlightTraveller['type'][] = [
    ...Array<FlightTraveller['type']>(quote.criteria.adults).fill('adult'),
    ...Array<FlightTraveller['type']>(quote.criteria.children).fill('child'),
    ...Array<FlightTraveller['type']>(quote.criteria.infants).fill('infant'),
  ];
  const booking = useMutation({
    onMutate: () => onPending(true),
    onSettled: () => onPending(false),
    mutationFn: async (request: ReturnType<typeof createFlightBookingSchema.parse>) =>
      flightsApi.book(request, await requireSessionToken(getToken)),
    onSuccess: (created) => router.replace('/account/flights/' + created.id),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !quote.bookingAvailable || Date.parse(quote.expiresAt) <= Date.now()) {
      setError('Check the current fare and services before continuing.');
      return;
    }
    const data = new FormData(event.currentTarget);
    const travellers = types.map((type, i) => {
      const get = (field: string) => data.get('passenger-' + i + '-' + field);
      return {
        type,
        title: get('title'),
        firstName: get('firstName'),
        lastName: get('lastName'),
        gender: get('gender'),
        dateOfBirth: get('dateOfBirth'),
        nationality: get('nationality'),
        passportNumber: get('passportNumber') || undefined,
        passportExpiry: get('passportExpiry') || undefined,
      };
    });
    const contact = Object.fromEntries(
      ['email', 'dialCode', 'phone', 'address', 'city', 'countryCode', 'countryName'].map(
        (field) => [field, data.get(field)],
      ),
    );
    const parsed = createFlightBookingSchema.safeParse({
      quoteId: quote.quoteId,
      idempotencyKey: getIdempotencyKey('flight-intent:' + userId + ':' + quote.quoteId),
      acceptedTerms: data.get('accept') === 'on',
      travellers,
      contact,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        'Check ' + (issue?.path.join(' ') || 'passenger details') + '. ' + (issue?.message || ''),
      );
      return;
    }
    setError('');
    booking.mutate(parsed.data);
  }
  return (
    <form
      autoComplete="off"
      className={styles.section}
      onSubmit={submit}
      aria-label="Flight booking details"
    >
      <h2>Passenger details</h2>
      <p>Use names and dates exactly as printed on each travel document.</p>
      {types.map((type, i) => {
        const prefix = 'passenger-' + i + '-';
        return (
          <fieldset
            key={prefix}
            disabled={booking.isPending}
            className="space-y-3 rounded-lg border p-4"
          >
            <legend className="px-1 font-semibold">
              Passenger {i + 1} · {type}
            </legend>
            <div className={styles.fields}>
              <label>
                Title
                <select name={prefix + 'title'} required defaultValue="">
                  <option value="" disabled>
                    Choose title
                  </option>
                  {['Mr', 'Mrs', 'Ms', 'Master', 'Miss'].map((title) => (
                    <option key={title}>{title}</option>
                  ))}
                </select>
              </label>
              <label>
                Given names
                <Input required name={prefix + 'firstName'} maxLength={60} />
              </label>
              <label>
                Surname
                <Input required name={prefix + 'lastName'} maxLength={60} />
              </label>
              <label>
                Gender on document
                <select required name={prefix + 'gender'} defaultValue="">
                  <option value="" disabled>
                    Choose gender
                  </option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                </select>
              </label>
              <label>
                Date of birth
                <Input
                  type="date"
                  required
                  name={prefix + 'dateOfBirth'}
                  max={new Date().toISOString().slice(0, 10)}
                />
              </label>
              <label>
                Nationality (2-letter code)
                <Input
                  required
                  name={prefix + 'nationality'}
                  pattern="[a-zA-Z]{2}"
                  maxLength={2}
                  placeholder="GB"
                />
              </label>
              <label>
                Passport number {quote.passportRequired ? '(required)' : '(optional)'}
                <Input
                  required={quote.passportRequired}
                  name={prefix + 'passportNumber'}
                  pattern="[a-zA-Z0-9]{3,20}"
                  maxLength={20}
                />
              </label>
              <label>
                Passport expiry
                <Input
                  required={quote.passportRequired}
                  type="date"
                  name={prefix + 'passportExpiry'}
                  min={quote.criteria.returnDate ?? quote.criteria.departureDate}
                />
              </label>
            </div>
          </fieldset>
        );
      })}
      <fieldset disabled={booking.isPending} className="space-y-3">
        <legend className="font-semibold">Booking contact</legend>
        <div className={styles.fields}>
          <label>
            Email
            <Input required type="email" name="email" maxLength={254} />
          </label>
          <label>
            Dialling code
            <Input required type="tel" name="dialCode" placeholder="+44" maxLength={4} />
          </label>
          <label>
            Telephone (national number)
            <Input required type="tel" name="phone" pattern="[0-9]{5,15}" maxLength={15} />
          </label>
          <label>
            Street address
            <Input required name="address" maxLength={250} />
          </label>
          <label>
            City
            <Input required name="city" maxLength={100} />
          </label>
          <label>
            Country name
            <Input required name="countryName" maxLength={80} />
          </label>
          <label>
            Country code
            <Input
              required
              name="countryCode"
              pattern="[a-zA-Z]{2}"
              maxLength={2}
              placeholder="GB"
            />
          </label>
        </div>
      </fieldset>
      <label>
        <input
          key={quote.quoteId}
          disabled={!canSubmit || booking.isPending}
          required
          type="checkbox"
          name="accept"
        />{' '}
        I accept the displayed itinerary, fare, and airline conditions for all passengers.
      </label>
      {error && <p role="alert">{error}</p>}
      {booking.error && <FlightError error={booking.error} />}
      <div>
        <Button disabled={booking.isPending || !canSubmit} type="submit">
          {booking.isPending ? 'Creating booking…' : 'Continue to payment'}
        </Button>
      </div>
    </form>
  );
}
