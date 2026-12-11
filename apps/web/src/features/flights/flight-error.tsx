import { RequestError } from '@/components/shared/request-error';
import { ApiError } from '@/services/api/api-client';

const messages: Record<string, string> = {
  FLIGHT_SERVICE_UNAVAILABLE:
    'An airline service selection has changed or overlaps another choice. Check the options and update the fare again.',
  FLIGHT_CANCELLATION_CONFLICT:
    'This cancellation request or its quoted charge has changed. Refresh the booking for the latest details.',
  FLIGHT_SPLIT_FARE:
    'The airline priced each direction separately. Search the outbound and return as one-way flights.',
  FLIGHT_OFFER_CHANGED: 'The itinerary or fare terms changed. Search again for current options.',
  FLIGHT_OFFER_EXPIRED: 'This flight offer has expired. Return to the search for current fares.',
  FLIGHT_SEARCH_UNAVAILABLE: 'Flight search is temporarily unavailable. Try again later.',
  FLIGHT_SUPPLIER_NOT_CONFIGURED: 'Live airline searches are not enabled.',
  FLIGHT_AUTHENTICATION_FAILED:
    'The flight service could not sign in to the airline supplier. Please try again later.',
  FLIGHT_SUPPLIER_UNAVAILABLE: 'The airline supplier could not be reached. Please try again later.',
  FLIGHT_REQUEST_REJECTED: 'The airline supplier could not complete this request.',
  INTERNAL_ERROR: 'The flight service encountered a problem. Please try again later.',
  FLIGHT_BOOKING_NOT_FOUND: 'This flight booking could not be found.',
  FLIGHT_QUOTE_NOT_FOUND: 'This flight quote could not be found. Search again for a current fare.',
  FLIGHT_BOOKING_UNAVAILABLE: 'Online booking is unavailable for this flight.',
  FLIGHT_QUOTE_USED: 'This fare has already been used. Open My flights to check your booking.',
  INVALID_FLIGHT_TRAVELLER:
    'Check each passenger’s age, nationality and passport validity for the full itinerary.',
  FLIGHT_PARTY_MISMATCH:
    'Check that the passenger details match the number of adults, children and infants on this fare.',
  DEPARTURE_PASSED: 'Choose a future departure date and search again.',
};
export function flightErrorMessage(error?: Error) {
  if (!(error instanceof ApiError)) return;
  if (error.status === 429) return 'Too many flight searches. Please wait before trying again.';
  if (Object.hasOwn(messages, error.code)) return messages[error.code];
}

export function FlightError({ error }: { error: Error }) {
  const message = flightErrorMessage(error);
  return message ? (
    <div role="alert" className="rounded-lg border bg-muted p-4">
      <p>{message}</p>
      {error instanceof ApiError && error.requestId && (
        <p className="mt-2 text-sm">Request reference {error.requestId}</p>
      )}
    </div>
  ) : (
    <RequestError error={error} />
  );
}
