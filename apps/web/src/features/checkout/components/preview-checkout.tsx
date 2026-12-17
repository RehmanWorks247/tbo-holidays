'use client';

import type { UpdateBookingGuestsRequest } from '@hotel/contracts';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { getPreviewFlight, previewStayPrice } from '@/features/hotel-search/data/preview-flights';
import {
  previewDealContext,
  type PreviewHotel,
  previewHref,
  previewMoney,
  type PreviewRoom,
  readPreviewStay,
} from '@/features/hotel-search/data/preview-hotels';

import { type CheckoutStep, CheckoutStepPanel, CheckoutSteps } from './checkout-steps';
import { PassengerForm } from './guest-details-form';
import liveStyles from './live-checkout.module.css';
import { PreviewPaymentStep } from './payment-methods';
import styles from './preview-checkout.module.css';
import { PreviewCheckoutSummary } from './preview-checkout-summary';
import {
  type PreviewTransferId,
  PreviewTransferOptions,
  transfersForPreviewStay,
} from './preview-transfer-options';

export function PreviewCheckout({ hotel, room }: { hotel: PreviewHotel; room: PreviewRoom }) {
  const params = useSearchParams();
  const stay = readPreviewStay(params);
  const [step, setStep] = useState<CheckoutStep>('Extras');
  const [transferId, setTransferId] = useState<PreviewTransferId | null>(null);
  const [pickup, setPickup] = useState('airport');
  const [passengers, setPassengers] = useState<UpdateBookingGuestsRequest>();
  const transfers = transfersForPreviewStay(hotel.destination);
  const transfer = transfers.options.find((item) => item.id === transferId);
  const flight = getPreviewFlight(hotel, stay);
  if (stay.product === 'hotel-flights' && !flight) {
    return (
      <div className={styles.page}>
        <h1>No sample flights match this stay</h1>
        <Link href={previewHref('/preview/hotels', stay)}>Change sample flights</Link>
      </div>
    );
  }
  const price = previewStayPrice(hotel, room, stay);
  const sampleTotal = price.total + (transfer?.priceMinor ?? 0);
  const rooms = stay.rooms.map((occupants, roomIndex) => ({
    ...occupants,
    roomIndex,
    name: room.name,
  }));
  const lead = passengers?.guests.find((guest) => guest.leadGuest);

  return (
    <div className={styles.page} lang="en" dir="ltr">
      <div className={styles.container}>
        <CheckoutSteps
          step={step}
          onReturn={{
            Extras: () => setStep('Extras'),
            Passengers: () => setStep('Passengers'),
          }}
        />
        <div className={liveStyles.columns}>
          <CheckoutStepPanel step={step}>
            {step === 'Extras' && (
              <>
                <div className={liveStyles.panel}>
                  <PreviewTransferOptions
                    selected={transferId}
                    route={transfers.route}
                    options={transfers.options}
                    pickup={pickup}
                    onSelect={setTransferId}
                    onPickupChange={setPickup}
                  />
                </div>
                <div className={styles.actions}>
                  <button
                    className={styles.continueButton}
                    type="button"
                    onClick={() => setStep('Passengers')}
                  >
                    Continue to passengers <ArrowRight size={17} aria-hidden="true" />
                  </button>
                </div>
              </>
            )}
            <div hidden={step !== 'Passengers'}>
              <h1 className="sr-only">Passenger details</h1>
              <p className={styles.demoNote}>
                Use sample passenger and contact details for this preview.
              </p>
              <PassengerForm
                preview
                booking={{
                  rooms,
                  guests: passengers?.guests ?? [],
                  contactEmail: passengers?.contactEmail,
                  contactPhone: passengers?.contactPhone,
                  specialRequest: passengers?.specialRequest,
                }}
                actionLabel="Continue to payment"
                onSubmit={(details) => {
                  setPassengers(details);
                  setStep('Payment');
                }}
              />
            </div>
            {step === 'Payment' && passengers && lead && (
              <PreviewPaymentStep
                total={previewMoney(sampleTotal)}
                contact={{
                  name: [lead.title, lead.firstName, lead.lastName].join(' '),
                  email: passengers.contactEmail,
                  phone: passengers.contactPhone,
                  specialRequest: passengers.specialRequest,
                }}
                onEdit={() => setStep('Passengers')}
              />
            )}
          </CheckoutStepPanel>
          <PreviewCheckoutSummary
            context={previewDealContext(params)}
            hotel={hotel}
            room={room}
            stay={stay}
            flight={flight}
            price={price}
            sampleTotal={sampleTotal}
            transfer={transfer}
            transferRoute={
              transfers.route
                ? transfers.route.airport + ' airport ↔ ' + transfers.route.city + ' hotel'
                : undefined
            }
            airportTransfer={Boolean(transfer && pickup === 'airport')}
          />
        </div>
      </div>
    </div>
  );
}
