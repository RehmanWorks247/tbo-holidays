'use client';

import Link from 'next/link';
import { useState } from 'react';

import { TravelBanner } from '@/components/shared/travel-banner';
import { Button } from '@/components/ui/button';
import { savedHotelsPath, shoppingPreview } from '@/config/env';

const questions = [
  {
    question: 'How do I search flights and check ticketing?',
    answer:
      'Open Flights, choose your airports, dates and passengers, and review the fare and airline rules. For eligible fares, enter passenger details and continue to secure checkout. Use test details for fares marked staging. My flights shows payment and ticketing status and holds your ticket once issued.',
  },
  {
    question: 'How do luggage, flight times and transfers work?',
    answer:
      'Use the flight and hotel planner to request your preferred outbound and return times, checked baggage and airport transfers. The travel team can confirm the airline, baggage allowance and available transfers for the itinerary.',
  },
  {
    question: 'How do I request a flight and hotel package?',
    answer:
      'Use the holiday planner to choose one or two cities, your flight preferences and rooms. Review the itinerary, sign in and send your enquiry. You can read the travel team’s reply under Package enquiries in your account. An enquiry does not reserve flights or hotels.',
  },
  {
    question: 'How do I find a hotel?',
    answer:
      'Search by country, city or hotel name. You can browse hotel information without choosing dates. Choose your dates, rooms and guests, then check live prices. Include every child’s age so the room search reflects everyone travelling.',
  },
  {
    question: 'When is my room price confirmed?',
    answer:
      'Prices depend on your dates, guests and currency. Selecting a room takes you to a fresh price and availability check. Review the total, meal plan, cancellation terms and any charges payable at the property before accepting. Availability is checked again before the hotel booking is submitted.',
  },
  {
    question: 'Does a payment receipt confirm my hotel?',
    answer:
      'Payment and hotel confirmation are separate. A payment receipt shows a verified payment. Your hotel is confirmed only when My trips shows “Booking confirmed” and a hotel confirmation reference. A pending or processing status is not a confirmed stay.',
  },
  {
    question: 'How do I save a hotel?',
    answer:
      'Use the heart on a hotel, then sign in if prompted. Saved hotels belong to your account and are available across your devices. Saving a hotel does not reserve a room or hold a price. Homepage destination inspiration and sample hotels are separate from your saved hotels.',
  },
  {
    question: 'Can I pay in installments?',
    answer:
      'Available payment methods appear at checkout. When offered, an installment option is managed by the payment provider and is subject to its eligibility checks and terms. Review the provider’s repayment schedule before agreeing. This site does not set or collect your installment repayments.',
  },
  {
    question: 'Where are my booking documents and emails?',
    answer:
      'Sign in and open a trip to see its payment and booking status, status history, and available documents. Receipts become available after verified payment, and hotel vouchers after confirmation. Payment and hotel confirmation emails are separate; your trip page remains the place to check the latest status.',
  },
  {
    question: 'How do cancellations and refunds work?',
    answer:
      'Open a confirmed booking in My trips to request cancellation. The current cancellation penalty must be verified and explicitly accepted by you. A request alone does not cancel your stay. Cancellation is complete only after the hotel confirms it; any refund is tracked separately in the booking details.',
  },
  {
    question: 'What if a search or payment option is unavailable?',
    answer:
      'Try again from the same search or booking. If payment or hotel confirmation is still processing, check the original booking status before starting another checkout. Only methods and room options available for your booking can be used. Sample preview pages never take payment or create bookings.',
  },
];

export function TravelHelp({ supportEmail }: { supportEmail?: string }) {
  const [search, setSearch] = useState('');
  const words = search.trim().toLocaleLowerCase('en-GB').split(/\s+/);
  const matches = questions.filter((q) =>
    words.every((word) => (q.question + ' ' + q.answer).toLocaleLowerCase('en-GB').includes(word)),
  );

  return (
    <div className="space-y-6" lang="en">
      <TravelBanner
        title="Travel help"
        photo="holiday-bay.webp"
        description="From finding a hotel to following your booking, here’s what to expect at each step."
      />
      {shoppingPreview && (
        <p role="note" className="rounded-xl bg-muted p-4">
          You’re viewing the team preview. You can compare test prices and save hotels in this tab.
          Sign-in, enquiries, bookings and payments are disabled.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button asChild variant="outline">
          <Link href="/flights">Find a flight</Link>
        </Button>
        <Button asChild>
          <Link href="/hotels">Find a hotel</Link>
        </Button>
        {!shoppingPreview && (
          <Button asChild variant="outline">
            <Link href="/bookings">Open My trips</Link>
          </Button>
        )}
        <Button asChild variant="outline">
          <Link href={savedHotelsPath}>Saved hotels</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/holidays?planner=1">Plan a flight + hotel holiday</Link>
        </Button>
      </div>
      <section
        aria-label="Frequently asked questions"
        className="divide-y rounded-2xl border bg-card px-6 sm:px-8"
      >
        <div className="space-y-2 py-6">
          <label htmlFor="help-search" className="font-semibold">
            Search travel help
          </label>
          <input
            id="help-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Try a topic like refunds or baggage"
            className="block w-full rounded-lg border bg-background p-3"
          />
          {search.trim() && (
            <p role="status" className="text-sm text-muted-foreground">
              {matches.length} matching {matches.length === 1 ? 'answer' : 'answers'}
            </p>
          )}
        </div>
        {matches.length === 0 && (
          <div className="space-y-3 py-6">
            <p>Try a broader word, or browse all the questions.</p>
            <Button variant="outline" onClick={() => setSearch('')}>
              Clear search
            </Button>
          </div>
        )}
        {matches.map(({ question, answer }) => (
          <details key={question} className="py-6">
            <summary className="cursor-pointer text-lg font-semibold">{question}</summary>
            <p className="mt-4 max-w-3xl leading-7 text-muted-foreground">{answer}</p>
          </details>
        ))}
      </section>
      {supportEmail && (
        <section className="rounded-xl border bg-card p-6">
          <h2 className="text-xl font-semibold">Contact the travel team</h2>
          <p className="mt-2">
            For help with an existing booking, include the booking reference in your message.
          </p>
          <a
            className="mt-3 inline-block font-semibold text-primary underline"
            href={'mailto:' + supportEmail}
          >
            {supportEmail}
          </a>
        </section>
      )}
    </div>
  );
}
