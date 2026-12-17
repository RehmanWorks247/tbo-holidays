'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type BookingGuestInput,
  type BookingResponse,
  hotelSpecialRequestSchema,
  type UpdateBookingGuestsRequest,
  updateBookingGuestsRequestSchema,
  type UserResponse,
} from '@hotel/contracts';
import { UserRound } from 'lucide-react';
import type { ComponentProps } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAccount } from '@/features/account/queries/use-account';
import { usePageMessages } from '@/providers/use-page-messages';

import styles from './guest-details-form.module.css';

type PassengerBooking = Pick<
  BookingResponse,
  'rooms' | 'guests' | 'contactEmail' | 'contactPhone' | 'specialRequest'
>;

const guestTitles = ['Mr', 'Mrs', 'Ms', 'Miss', 'Master'] as const;

function initialGuests(booking: PassengerBooking): BookingGuestInput[] {
  if (booking.guests.length) {
    // The API groups saved guests by room without promising an order within each room.
    return booking.rooms.flatMap((room) => {
      const guests = booking.guests.filter((guest) => guest.roomIndex === room.roomIndex);
      return [
        ...guests.filter((guest) => guest.leadGuest),
        ...guests.filter((guest) => !guest.leadGuest && guest.type === 'ADULT'),
        ...guests.filter((guest) => guest.type === 'CHILD'),
      ];
    });
  }
  return booking.rooms.flatMap((room) => [
    ...Array.from({ length: room.adults }, (_, index): BookingGuestInput => ({
      roomIndex: room.roomIndex,
      title: 'Mr',
      firstName: '',
      lastName: '',
      type: 'ADULT',
      leadGuest: room.roomIndex === 0 && index === 0,
    })),
    ...room.childrenAges.map((age): BookingGuestInput => ({
      roomIndex: room.roomIndex,
      title: 'Master',
      firstName: '',
      lastName: '',
      type: 'CHILD',
      age,
      leadGuest: false,
    })),
  ]);
}

type PassengerFormProps = {
  booking: PassengerBooking;
  onSubmit: (request: UpdateBookingGuestsRequest) => void;
  pending?: boolean;
  disabled?: boolean;
  profile?: UserResponse['profile'];
  preview?: boolean;
  actionLabel?: string;
};

function PassengerField({
  label,
  error,
  id,
  ...props
}: ComponentProps<'input'> & { label: string; error?: string; id: string }) {
  const errorId = error ? id + '-error' : undefined;
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <Input id={id} required aria-invalid={Boolean(error)} aria-describedby={errorId} {...props} />
      {error && (
        <p id={errorId} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function GuestDetailsForm(
  props: Pick<PassengerFormProps, 'booking' | 'onSubmit' | 'pending' | 'disabled'>,
) {
  const account = useAccount();
  return <PassengerForm {...props} profile={account.data?.profile} />;
}

export function PassengerForm({
  booking,
  onSubmit,
  pending = false,
  disabled = false,
  profile,
  preview = false,
  actionLabel,
}: PassengerFormProps) {
  const {
    messages: { booking: copy },
    locale,
    dir,
    t,
  } = usePageMessages(preview ? 'en-GB' : undefined);
  const {
    register,
    handleSubmit,
    formState: { errors },
    getValues,
    setValue,
  } = useForm<UpdateBookingGuestsRequest>({
    resolver: zodResolver(updateBookingGuestsRequestSchema),
    defaultValues: {
      guests: initialGuests(booking),
      contactEmail: booking.contactEmail ?? '',
      contactPhone: booking.contactPhone ?? '',
      specialRequest: booking.specialRequest,
    },
  });
  const guests = getValues('guests').map((guest, index) => ({ guest, index }));
  const numbers = new Intl.NumberFormat(locale);
  function fillLeadGuest(index: number) {
    if (!profile) return;
    const options = { shouldDirty: true, shouldValidate: true };
    setValue(`guests.${index}.firstName`, profile.firstName, options);
    setValue(`guests.${index}.lastName`, profile.lastName, options);
    if (profile.phone) setValue('contactPhone', profile.phone, options);
  }
  return (
    <form
      noValidate
      onSubmit={handleSubmit(onSubmit)}
      className={styles.form}
      aria-label={copy.guests.formLabel}
      autoComplete={preview ? 'off' : 'on'}
      lang={locale}
      dir={dir}
    >
      {booking.rooms.map((room) => {
        const roomGuests = guests.filter(({ guest }) => guest.roomIndex === room.roomIndex);
        const adults = roomGuests.filter(({ guest }) => guest.type === 'ADULT');
        return (
          <section
            className={styles.room}
            key={room.roomIndex}
            aria-labelledby={`room-heading-${room.roomIndex}`}
          >
            <header className={styles.roomHeader}>
              <h2 id={`room-heading-${room.roomIndex}`}>
                {t(copy.guests.room, { number: room.roomIndex + 1 })}
              </h2>
              <p>{room.name}</p>
            </header>
            {roomGuests.map(({ guest, index }) => {
              const problems = errors.guests?.[index];
              const passengerLabel =
                guest.type === 'ADULT'
                  ? `${copy.guests.adult} ${numbers.format(adults.findIndex((adult) => adult.index === index) + 1)}`
                  : t(copy.guests.child, { age: guest.age ?? '' });
              return (
                <fieldset className={styles.passenger} key={index} disabled={pending || disabled}>
                  <legend className="sr-only">
                    {passengerLabel}
                    {guest.leadGuest && ` · ${copy.details.leadGuest}`}
                  </legend>
                  <div className={styles.intro}>
                    <UserRound aria-hidden="true" strokeWidth={1.6} size={36} />
                    <div>
                      <h3>
                        {passengerLabel}
                        {guest.leadGuest && ` · ${copy.details.leadGuest}`}
                      </h3>
                      {guest.leadGuest && (
                        <p lang="en">You’ll be the main contact for this booking.</p>
                      )}
                      <p>{copy.guests.guidance}</p>
                    </div>
                  </div>
                  {profile && guest.leadGuest && (
                    <Button
                      className={styles.savedDetails}
                      type="button"
                      variant="outline"
                      lang="en"
                      onClick={() => fillLeadGuest(index)}
                    >
                      Use my saved details
                    </Button>
                  )}
                  <div className={styles.fields}>
                    <div className={styles.field}>
                      <label htmlFor={`title-${index}`}>{copy.guests.title}</label>
                      <select
                        id={`title-${index}`}
                        required
                        autoComplete={
                          preview ? 'off' : `section-passenger${index} honorific-prefix`
                        }
                        {...register(`guests.${index}.title`)}
                        aria-invalid={Boolean(problems?.title)}
                        aria-describedby={problems?.title ? `title-error-${index}` : undefined}
                      >
                        {guestTitles.map((title) => (
                          <option key={title} value={title}>
                            {copy.guests.titles[title]}
                          </option>
                        ))}
                      </select>
                      {problems?.title && (
                        <p id={`title-error-${index}`} className="field-error">
                          {copy.guests.titleError}
                        </p>
                      )}
                    </div>
                    <PassengerField
                      id={`first-name-${index}`}
                      label={copy.guests.firstName}
                      autoComplete={preview ? 'off' : `section-passenger${index} given-name`}
                      dir="auto"
                      maxLength={100}
                      error={problems?.firstName && copy.guests.firstNameError}
                      {...register(`guests.${index}.firstName`)}
                    />
                    <PassengerField
                      id={`last-name-${index}`}
                      label={copy.guests.lastName}
                      autoComplete={preview ? 'off' : `section-passenger${index} family-name`}
                      dir="auto"
                      maxLength={100}
                      error={problems?.lastName && copy.guests.lastNameError}
                      {...register(`guests.${index}.lastName`)}
                    />
                    {guest.leadGuest && (
                      <>
                        <PassengerField
                          id="contact-email"
                          label={copy.guests.contactEmail}
                          type="email"
                          dir="ltr"
                          maxLength={254}
                          autoComplete={preview ? 'off' : 'email'}
                          error={errors.contactEmail && copy.guests.emailError}
                          {...register('contactEmail')}
                        />
                        <PassengerField
                          id="contact-phone"
                          label={copy.guests.contactPhone}
                          type="tel"
                          dir="ltr"
                          maxLength={30}
                          autoComplete={preview ? 'off' : 'tel'}
                          error={errors.contactPhone && copy.guests.phoneError}
                          {...register('contactPhone')}
                        />
                        <div className={styles.field} lang="en">
                          <label htmlFor="hotel-request">
                            Special request for the hotel (optional)
                          </label>
                          <select
                            id="hotel-request"
                            defaultValue={booking.specialRequest ?? ''}
                            aria-describedby="hotel-request-hint"
                            aria-invalid={Boolean(errors.specialRequest)}
                            {...register('specialRequest', {
                              setValueAs: (value: string) => (value === '' ? undefined : value),
                            })}
                          >
                            <option value="">No preference</option>
                            {hotelSpecialRequestSchema.options.map((request) => (
                              <option key={request} value={request}>
                                {request}
                              </option>
                            ))}
                          </select>
                          <p id="hotel-request-hint" className={styles.requestHint}>
                            Requests depend on hotel availability. Keep card details and other
                            sensitive information out of this form.
                          </p>
                          {errors.specialRequest && (
                            <p role="alert" className="field-error">
                              Choose an option from the list.
                            </p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </fieldset>
              );
            })}
          </section>
        );
      })}
      {(errors.guests?.message || errors.guests?.root) && (
        <p className="field-error" role="alert">
          {copy.guests.detailsError}
        </p>
      )}
      <Button className={styles.continue} type="submit" disabled={pending || disabled}>
        {pending ? copy.guests.preparing : (actionLabel ?? copy.guests.continue)}
      </Button>
    </form>
  );
}
