'use client';

import { flightTimes, holidayBoards, type HolidayPlan, holidayPlanSchema } from '@hotel/contracts';
import { CalendarDays, Copy, MapPin, Plane, Plus, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useId, useState } from 'react';

import { TravelBanner } from '@/components/shared/travel-banner';
import { Button } from '@/components/ui/button';
import { savedHotelsPath, shoppingPreview } from '@/config/env';
import { HotelDestinationPicker } from '@/features/hotel-search/components/hotel-destination-picker';
import { PreviewGuestsPicker } from '@/features/hotel-search/components/preview-guests-picker';
import { useHotelDestinations } from '@/features/hotel-search/queries/use-hotel-destinations';
import { useHydrated } from '@/lib/use-hydrated';

import { addNights, editedItinerary, initialPlan, planHref, shareablePlanHref } from './itinerary';
import { ItinerarySummary } from './itinerary-summary';
import { PackageAirportPicker } from './package-airport-picker';
import styles from './planner.module.css';
import { RequestHolidayButton } from './request-holiday-button';
import { SaveHolidayButton } from './save-holiday-button';

export function HolidayPlanner({
  today,
  saved,
  invalid,
  draft,
}: {
  today: string;
  saved: HolidayPlan | null;
  draft?: HolidayPlan | null;
  invalid: boolean;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const id = useId();
  const [plan, setPlan] = useState<HolidayPlan>(saved ?? draft ?? initialPlan(today));
  const directory = useHotelDestinations();
  const firstStop = plan.stops[0];
  const firstCountry =
    firstStop?.countryCode ??
    directory.data?.destinations.find((city) => city.id === firstStop?.destinationId)?.countryCode;
  const [editing, setEditing] = useState(!saved);
  const [error, setError] = useState('');
  const [shared, setShared] = useState('');
  const [manualLink, setManualLink] = useState('');
  const canShare = shareablePlanHref(planHref(plan));
  function changeStop(index: number, patch: Partial<HolidayPlan['stops'][number]>) {
    setPlan({ ...plan, stops: plan.stops.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  }
  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validated = holidayPlanSchema.safeParse(editedItinerary(saved, plan));
    if (!validated.success || plan.departure < today) {
      setError(
        plan.departure < today
          ? 'Choose a departure date from today onwards.'
          : 'Enter valid, different city names and choose a stay of 1–30 nights in each city.',
      );
      return;
    }
    setError('');
    setShared('');
    setManualLink('');
    const updated = validated.data;
    setPlan(updated);
    const next = planHref(updated);
    if (!shareablePlanHref(next) || (saved && next === planHref(saved))) setEditing(false);
    else router.push(next, { scroll: false });
  }
  async function share() {
    const url = new URL(planHref(plan), location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setManualLink('');
      setShared('Itinerary link copied.');
    } catch {
      setManualLink(url);
      setShared('Select and copy your itinerary link.');
    }
  }
  return (
    <div className={styles.planner} lang="en">
      <TravelBanner
        title="Plan a flight + hotel holiday"
        photo="italy.jpg"
        description={
          shoppingPreview
            ? 'Choose your departure airport, plan your stay and share your itinerary with a link.'
            : 'Choose your departure airport, build your stay and send the itinerary to our travel team for a tailored package enquiry.'
        }
      />
      {invalid && (
        <p role="alert" className={styles.notice}>
          This itinerary link is incomplete. You can start a new plan below.
        </p>
      )}
      <div className={styles.columns}>
        <section
          className={styles.panel}
          aria-label={editing ? 'Holiday planner' : 'Itinerary review'}
        >
          {editing ? (
            <form onSubmit={review} aria-label="Plan your holiday">
              <h2>
                <Plane aria-hidden="true" /> Flights and dates
              </h2>
              <div className={styles.fields}>
                <div className={styles.airport}>
                  <PackageAirportPicker
                    mode="enquiry"
                    destination={firstStop?.city}
                    countryCode={firstCountry}
                    airport={plan.airport}
                    additionalAirports={plan.additionalAirports}
                    onChange={(airport, additionalAirports) =>
                      setPlan({ ...plan, airport, additionalAirports })
                    }
                  />
                </div>
                <label>
                  Departure date
                  <input
                    type="date"
                    min={today}
                    max="9998-12-31"
                    value={plan.departure}
                    required
                    onChange={(e) => setPlan({ ...plan, departure: e.target.value })}
                  />
                </label>
                <label>
                  Date flexibility
                  <select
                    value={plan.flexibility}
                    onChange={(e) =>
                      setPlan({
                        ...plan,
                        flexibility: Number(e.target.value) as HolidayPlan['flexibility'],
                      })
                    }
                  >
                    <option value={0}>Exact dates</option>
                    <option value={3}>Up to 3 days either way</option>
                    <option value={7}>Up to 7 days either way</option>
                  </select>
                </label>
                <div className={styles.guests}>
                  <PreviewGuestsPicker
                    rooms={plan.rooms}
                    onChange={(rooms) => setPlan({ ...plan, rooms })}
                  />
                </div>
              </div>
              <h2>
                <MapPin aria-hidden="true" /> Your stay
              </h2>
              {plan.stops.map((stop, i) => (
                <div className={styles.stop} key={i}>
                  <div className={styles.location}>
                    <label htmlFor={id + '-stop-' + i}>
                      {i === 0 ? 'First destination' : 'Second destination'}
                    </label>
                    <HotelDestinationPicker
                      id={id + '-stop-' + i}
                      departureDate={
                        plan.departure && i > 0 && Number.isInteger(plan.stops[0]?.nights)
                          ? addNights(plan.departure, plan.stops[0]!.nights)
                          : plan.departure
                      }
                      purpose="package"
                      value={{
                        destination: stop.destinationId ?? stop.city,
                        hotelId: stop.hotelId,
                        hotelName: stop.hotelName,
                      }}
                      initialLabel={[stop.hotelName, stop.city, stop.region]
                        .filter(Boolean)
                        .join(', ')}
                      onChange={(location) =>
                        changeStop(i, {
                          city: location.cityName,
                          countryCode: location.countryCode,
                          region: location.region,
                          destinationId:
                            location.destination !== location.cityName
                              ? location.destination
                              : undefined,
                          hotelId: location.hotelId,
                          hotelName: location.hotelName,
                          requestedRoom:
                            location.hotelId === stop.hotelId ? stop.requestedRoom : undefined,
                        })
                      }
                    />
                  </div>
                  <label>
                    Nights in {i === 0 ? 'first' : 'second'} city
                    <input
                      type="number"
                      required
                      min={1}
                      max={30}
                      value={stop.nights || ''}
                      onChange={(e) => changeStop(i, { nights: Number(e.target.value) })}
                    />
                  </label>
                  {i === 1 && (
                    <button
                      className={styles.remove}
                      type="button"
                      aria-label="Remove second destination"
                      onClick={() => setPlan({ ...plan, stops: plan.stops.slice(0, 1) })}
                    >
                      <X size={17} />
                    </button>
                  )}
                  {stop.hotelName && (
                    <p className={styles.property}>
                      {stop.hotelId?.startsWith('mock-')
                        ? 'Sample hotel preference'
                        : 'Requested hotel'}{' '}
                      · {stop.hotelName}{' '}
                      <button
                        type="button"
                        className="underline"
                        onClick={() =>
                          changeStop(i, {
                            hotelId: undefined,
                            hotelName: undefined,
                            requestedRoom: undefined,
                          })
                        }
                      >
                        Remove hotel preference
                      </button>
                    </p>
                  )}
                </div>
              ))}
              {plan.stops.length === 1 && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setPlan({ ...plan, stops: [...plan.stops, { city: '', nights: 3 }] })
                  }
                >
                  <Plus size={17} /> Add another destination
                </Button>
              )}
              <h2>
                <CalendarDays aria-hidden="true" /> Travel preferences
              </h2>
              <div className={styles.fields}>
                <label>
                  Board basis
                  <select
                    value={plan.board}
                    onChange={(e) =>
                      setPlan({ ...plan, board: e.target.value as HolidayPlan['board'] })
                    }
                  >
                    {holidayBoards.map((board) => (
                      <option key={board}>{board}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Checked bags for the group
                  <select
                    value={plan.checkedBags ?? ''}
                    onChange={(e) =>
                      setPlan({
                        ...plan,
                        checkedBags: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                  >
                    <option value="">No preference</option>
                    {Array.from({ length: 25 }, (_, n) => (
                      <option key={n} value={n}>
                        {n === 0
                          ? 'Hand luggage only'
                          : n + (n === 1 ? ' checked bag' : ' checked bags')}
                      </option>
                    ))}
                  </select>
                </label>
                {(['outboundTime', 'returnTime'] as const).map((key) => (
                  <label key={key}>
                    {key === 'outboundTime' ? 'Outbound flight time' : 'Return flight time'}
                    <select
                      value={plan[key] ?? ''}
                      onChange={(e) => setPlan({ ...plan, [key]: e.target.value || undefined })}
                    >
                      <option value="">Any time</option>
                      {flightTimes.map((time) => (
                        <option key={time}>{time}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <div className={styles.checks}>
                <label>
                  <input
                    type="checkbox"
                    checked={plan.direct}
                    onChange={(e) => setPlan({ ...plan, direct: e.target.checked })}
                  />
                  Prefer direct flights
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={plan.transfers}
                    onChange={(e) => setPlan({ ...plan, transfers: e.target.checked })}
                  />
                  Include airport transfers
                </label>
              </div>
              {error && <p role="alert">{error}</p>}
              <Button size="lg" type="submit" disabled={!hydrated}>
                Review itinerary
              </Button>
            </form>
          ) : (
            <>
              <h2>Your itinerary</h2>
              <ItinerarySummary plan={plan} hotelLinks />
              <p className={styles.note}>
                {shoppingPreview
                  ? canShare
                    ? 'Copy the link to reopen or share your itinerary. Enquiries and bookings are disabled in this preview.'
                    : 'This itinerary is too long to share by link. Edit your preferences to shorten it.'
                  : 'Your travel team can check fares and hotel options for these preferences. Sending an enquiry creates no reservation or charge.'}
              </p>
              <div className={styles.actions}>
                {!shoppingPreview && (
                  <>
                    <RequestHolidayButton plan={plan} label="Request a package" />
                    <SaveHolidayButton plan={plan} />
                  </>
                )}
                <Button variant="outline" disabled={!hydrated} onClick={() => setEditing(true)}>
                  Edit itinerary
                </Button>
                {canShare && (
                  <Button
                    variant={shoppingPreview ? 'action' : 'ghost'}
                    disabled={!hydrated}
                    onClick={share}
                  >
                    <Copy size={15} />
                    {shoppingPreview ? 'Copy itinerary link' : 'Copy link'}
                  </Button>
                )}
              </div>
              {shared && <p role="status">{shared}</p>}
              {manualLink && (
                <label>
                  Itinerary link
                  <input readOnly value={manualLink} onFocus={(e) => e.target.select()} />
                </label>
              )}
            </>
          )}
        </section>
        <aside className={styles.aside}>
          <Image
            src="/images/hotels/boutique-courtyard.jpg"
            alt="A sunlit hotel courtyard"
            width={800}
            height={650}
            priority
          />
          <div>
            <h2>Planning your route</h2>
            <p>
              Spend the whole trip in one place or split your nights between two cities.{' '}
              {shoppingPreview
                ? 'Browse hotels for each stop and save your favourites in this tab.'
                : 'Browse hotels for each stop, or ask our team about the whole journey.'}
            </p>
            {shoppingPreview ? (
              <Link href={savedHotelsPath}>Saved hotels</Link>
            ) : (
              <Link href="/account/enquiries">My package enquiries</Link>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
