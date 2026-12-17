'use client';

import type { BookingResponse, PaymentMethodsResponse } from '@hotel/contracts';
import { CreditCard, LockKeyhole, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { formatMoney } from '@/lib/format-money';
import { usePageMessages } from '@/providers/use-page-messages';

import styles from './payment-methods.module.css';

type Contact = {
  name: string;
  email?: string;
  phone?: string;
  specialRequest?: BookingResponse['specialRequest'];
};

export function PaymentUnavailableNotice() {
  return (
    <p role="status" className={styles.notice} lang="en">
      Online payment is not available yet
    </p>
  );
}

function PaymentReview({
  total,
  contact,
  onEdit,
  onPay,
  disabled,
  pending = false,
  preview = false,
  reserved = false,
  notice,
  statusLink,
}: {
  total: string;
  contact: Contact;
  onEdit?: () => void;
  onPay?: () => void;
  disabled: boolean;
  pending?: boolean;
  preview?: boolean;
  reserved?: boolean;
  notice?: ReactNode;
  statusLink?: ReactNode;
}) {
  return (
    <div className={styles.review} lang="en">
      <section className={styles.panel} aria-labelledby="payment-option-heading">
        <h1 id="payment-option-heading" className={styles.heading}>
          <CreditCard aria-hidden="true" /> Choose a payment option
        </h1>
        <div className={styles.plans} role="group" aria-labelledby="payment-option-heading">
          {['Low deposit', 'Standard deposit'].map((plan) => (
            <label key={plan} className={styles.plan}>
              <span>
                <strong>{plan}</strong>
                <small>Unavailable for this booking</small>
              </span>
              <input type="radio" name="payment-plan" disabled aria-label={plan} />
            </label>
          ))}
          <label className={styles.selectedPlan}>
            <span>
              <strong>Pay in full</strong>
              <small>Pay for your stay in one payment.</small>
            </span>
            <input type="radio" name="payment-plan" checked readOnly aria-label="Pay in full" />
            <span className={styles.due}>
              <span>{preview ? 'Sample total' : 'Pay today'}</span>
              <b>{total}</b>
            </span>
          </label>
        </div>
      </section>

      <section className={styles.panel} aria-labelledby="payment-method-heading">
        <h2 id="payment-method-heading" className={styles.heading}>
          <ShieldCheck aria-hidden="true" /> Choose a payment method
        </h2>
        <div className={styles.methods}>
          <label className={styles.stripe}>
            <CreditCard aria-hidden="true" />
            <span>
              <strong>Credit or debit card</strong>
              <small>Enter your card details and billing address on Stripe Checkout.</small>
            </span>
            <input
              type="radio"
              name="payment-method"
              aria-label="Credit or debit card"
              checked={preview || !disabled}
              disabled={disabled}
              readOnly
            />
          </label>
          <button
            type="button"
            className={styles.paypal}
            aria-label="PayPal, currently unavailable"
            disabled
          >
            <span className={styles.wordmark}>
              Pay<span>Pal</span>
            </span>
            <small>Currently unavailable</small>
          </button>
        </div>

        <div className={styles.section}>
          <h3>Booking contact details</h3>
          <dl className={styles.contact}>
            <div>
              <dt>Name</dt>
              <dd dir="auto">{contact.name}</dd>
            </div>
            {contact.email && (
              <div>
                <dt>Email</dt>
                <dd dir="auto">{contact.email}</dd>
              </div>
            )}
            {contact.phone && (
              <div>
                <dt>Phone</dt>
                <dd dir="auto">{contact.phone}</dd>
              </div>
            )}
            {contact.specialRequest && (
              <div>
                <dt>Hotel request</dt>
                <dd>{contact.specialRequest} (subject to availability)</dd>
              </div>
            )}
          </dl>
          {onEdit && (
            <button type="button" className={styles.textAction} disabled={pending} onClick={onEdit}>
              Amend passenger details
            </button>
          )}
        </div>
        <div className={styles.section}>
          <h3>Important information</h3>
          <p>
            Once we receive your payment, we’ll request your reservation from the hotel. You can
            follow its confirmation in My trips.
          </p>
        </div>

        {notice}
        <div className={styles.actions}>
          {statusLink}
          <button
            className={styles.payButton}
            type="button"
            disabled={disabled || pending}
            onClick={onPay}
          >
            <LockKeyhole size={17} aria-hidden="true" />
            {pending
              ? 'Opening Stripe Checkout…'
              : reserved
                ? 'Resume Stripe Checkout'
                : 'Pay ' + total + ' today'}
          </button>
        </div>
      </section>
    </div>
  );
}

export function PreviewPaymentStep({
  total,
  contact,
  onEdit,
}: {
  total: string;
  contact: Contact;
  onEdit: () => void;
}) {
  return (
    <PaymentReview
      total={total}
      contact={contact}
      onEdit={onEdit}
      preview
      disabled
      notice={<p className={styles.notice}>UI preview — no payment is taken.</p>}
    />
  );
}

export function HotelPaymentStep({
  booking,
  methods,
  methodsError,
  pending,
  originalBrowser,
  reserved,
  onPay,
  onEdit,
}: {
  booking: BookingResponse;
  methods?: PaymentMethodsResponse;
  methodsError?: Error | null;
  pending: boolean;
  originalBrowser: boolean;
  reserved: boolean;
  onPay: () => void;
  onEdit: () => void;
}) {
  const {
    locale,
    messages: { booking: copy },
  } = usePageMessages();
  const lead = booking.guests.find((guest) => guest.leadGuest);
  const canPay =
    methods?.provider === 'stripe' &&
    methods.checkoutAvailable &&
    methods.methods.some((method) => method.id === 'card');
  const originalStripe =
    !reserved || booking.payments?.some((payment) => payment.provider === 'stripe');
  let notice: ReactNode;
  if (reserved && !originalStripe) {
    notice = <p className={styles.notice}>Follow the original payment in My trips.</p>;
  } else if (!originalBrowser) {
    notice = (
      <p className={styles.notice}>
        To resume this payment, open the browser where you started checkout.
      </p>
    );
  } else if (methodsError) {
    notice = <RequestError error={methodsError} />;
  } else if (!methods) {
    notice = (
      <p role="status" className={styles.notice}>
        Checking payment options…
      </p>
    );
  } else if (!canPay) {
    notice = <PaymentUnavailableNotice />;
  }
  return (
    <PaymentReview
      total={formatMoney(booking.price, locale)}
      contact={{
        name: lead ? [lead.title, lead.firstName, lead.lastName].join(' ') : 'Lead passenger',
        email: booking.contactEmail,
        phone: booking.contactPhone,
        specialRequest: booking.specialRequest,
      }}
      disabled={!canPay || !originalBrowser || !originalStripe || Boolean(methodsError)}
      pending={pending}
      reserved={reserved}
      onEdit={reserved ? undefined : onEdit}
      onPay={onPay}
      notice={notice}
      statusLink={
        reserved && (
          <Link className={styles.textAction} href={'/booking/' + booking.id}>
            {copy.checkout.viewStatus}
          </Link>
        )
      }
    />
  );
}
