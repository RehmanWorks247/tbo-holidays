import { expect, it } from 'vitest';

import { airCertificationPayload } from './tbo-air-certification';

it('retains typed certification evidence and removes nested personal data and authentication values', () => {
  const privateValue = 'private-test-value';
  const data = airCertificationPayload(
    'Book',
    {
      TokenId: privateValue,
      Password: privateValue,
      Itinerary: {
        Passenger: [
          {
            LastName: privateValue,
            PassportNo: privateValue,
            Fare_BE: { BaseFare: 23, Tax: 2, Currency: 'GBP' },
            Mobile1: privateValue,
          },
        ],
        Segments_BE: [
          { Origin: { Airport: { AirportCode: 'LHR' }, DepTime: '2030-01-05T10:00:00' } },
        ],
      },
    },
    [
      {
        IsSuccess: true,
        Status: 1,
        AgentRefNo: privateValue,
        Alerts: [{ Message: privateValue }],
        PNR: privateValue,
        Unknown: privateValue,
        Fare: { BaseFare: privateValue },
      },
    ],
  );
  expect(data.requestJson).toMatchObject({
    Itinerary: {
      Passenger: [{ LastName: '[redacted]', Fare_BE: { BaseFare: 23, Tax: 2, Currency: 'GBP' } }],
    },
  });
  expect(data.responseJson).toMatchObject([{ IsSuccess: true, Status: 1, PNR: '[redacted]' }]);
  expect(JSON.stringify(data)).not.toContain(privateValue);
});
