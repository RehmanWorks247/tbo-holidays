// Certification files can be shared with support. Keep only documented, typed
// itinerary/price/status values. New supplier fields stay private by default.
type Projection = null | boolean | number | string | Projection[] | { [key: string]: Projection };

const containers = new Set([
  'Response',
  'Results',
  'Segments',
  'Segments_BE',
  'Origin',
  'Destination',
  'Airport',
  'Airline',
  'Fare',
  'Fare_BE',
  'FareBreakdown',
  'FareRules',
  'Meal',
  'MealDynamic',
  'Baggage',
  'SeatPreference',
  'SeatDynamic',
  'SegmentSeat',
  'RowSeats',
  'Seats',
  'Itinerary',
  'Passenger',
  'Ticket',
  'PaxMeal',
  'PaxMealDynamic',
  'PaxBaggage',
  'PaxSeat',
  'Errors',
  'Error',
  'ChangeInItinerary',
]);
const booleans = new Set([
  'IsSuccess',
  'IsRefundable',
  'IsLCC',
  'IsLcc',
  'IsDomestic',
  'DirectFlight',
  'OneStopFlight',
  'IsLeadPax',
  'IsPriceChanged',
  'IsTimeChanged',
  'IsArrivalTimeChanged',
  'IsDepartureTimeChanged',
  'IsPriceChangeAccepted',
  'ConfirmPriceChangeTicket',
  'SSRDenied',
  'IsBaggageChangeAtTicket',
  'RefundApplicable',
  'Ticketed',
  'IsPassportRequiredAtBook',
  'IsPassportRequiredAtTicket',
  'IsMealRequired',
  'IsBaggageRequired',
  'IsSeatRequired',
  'IsGSTMandatory',
  'IsHoldAllowed',
  'NonRefundable',
]);
const counts = new Set([
  'AdultCount',
  'ChildCount',
  'InfantCount',
  'TaskType',
  'ProcessType',
  'JourneyType',
  'FlightCabinClass',
  'ResponseStatus',
  'Status',
  'ErrorCode',
  'Source',
  'FlightBookingSource',
  'SearchType',
  'Type',
  'Weight',
  'Quantity',
  'WayType',
  'BookingMode',
  'PaymentMode',
  'AvailabilityType',
  'AvailablityType',
]);
const amounts = new Set([
  'RefundAmout',
  'BaseFare',
  'Tax',
  'PublishedFare',
  'OfferedFare',
  'Price',
  'OtherCharges',
  'AdditionalTxnFeeOfrd',
  'AdditionalTxnFeePub',
]);
const airports = new Set(['Origin', 'Destination', 'AirportCode', 'CityCode']);
const schedule = new Set([
  'PreferredDepartureTime',
  'PreferredArrivalTime',
  'DepartureTime',
  'ArrivalTime',
  'DepTime',
  'ArrTime',
  'TravelDate',
]);
const privateFields = new Set([
  'UserName',
  'Password',
  'IPAddress',
  'EndUserIp',
  'TokenId',
  'TraceId',
  'TrackingId',
  'ResultId',
  'ResultIndex',
  'BookingId',
  'PNR',
  'CreditNote',
  'SelectedPax',
  'SelectedSector',
  'TicketNumber',
  'AgentRefNo',
  'FirstName',
  'LastName',
  'Title',
  'Gender',
  'DateOfBirth',
  'Nationality',
  'Country',
  'City',
  'Email',
  'Mobile1',
  'Mobile1CountryCode',
  'AddressLine1',
  'PassportNo',
  'PassportExpiry',
]);

function field(key: string, value: unknown): Projection | undefined {
  if (privateFields.has(key)) return '[redacted]';
  if (typeof value === 'boolean' && booleans.has(key)) return value;
  if (counts.has(key) && typeof value === 'number' && Number.isSafeInteger(value)) return value;
  if (
    amounts.has(key) &&
    ((typeof value === 'number' && Number.isFinite(value)) ||
      (typeof value === 'string' && /^\d{1,12}(\.\d{1,8})?$/.test(value)))
  )
    return value;
  if (typeof value === 'string') {
    if (
      (airports.has(key) || key === 'Currency' || key === 'PreferredCurrency') &&
      /^[A-Z]{3}$/.test(value)
    )
      return value;
    if ((key === 'AirlineCode' || key === 'ValidatingAirlineCode') && /^[A-Z0-9]{2,3}$/.test(value))
      return value;
    if (key === 'FlightNumber' && /^\d{1,5}[A-Z]?$/.test(value)) return value;
    if (
      schedule.has(key) &&
      /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,7})?)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(value)
    )
      return value;
    if (key === 'BookingMode' && value === 'API') return value;
    if (key === 'Status' && value === 'OK') return value;
  }
  if (containers.has(key)) return project(value);
  return undefined;
}
function project(value: unknown): Projection {
  if (Array.isArray(value)) return value.map(project);
  if (value === null || typeof value !== 'object') return null;
  const result: Record<string, Projection> = {};
  for (const [key, raw] of Object.entries(value)) {
    const safe = field(key, raw);
    if (safe !== undefined) result[key] = safe;
  }
  return result;
}

export function airCertificationPayload(_operation: string, request: unknown, response: unknown) {
  return { requestJson: project(request), responseJson: project(response) };
}
