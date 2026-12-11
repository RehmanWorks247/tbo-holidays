// Synthetic inventory for local provider checks. No outbound network calls.
const http = require('node:http');
const { randomUUID } = require('node:crypto');

http
  .createServer(async (req, res) => {
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const operation = new URL(req.url, 'http://localhost').pathname
      .split('/')
      .filter(Boolean)
      .at(-1);
    if (req.method !== 'POST') return send(405, {});
    if (operation === 'ValidateAgency') {
      if (body.BookingMode !== 'API' || body.Password !== 'synthetic' || !body.IPAddress)
        return send(403, {});
      const token = randomUUID();
      await pm.state.set('session.' + token, true);
      return send(200, { IsSuccess: true, TokenId: token, Errors: [] });
    }
    if (!(await pm.state.get('session.' + body.TokenId))) return send(401, {});
    const envelope = (data) =>
      send(200, { Response: { ResponseStatus: 1, Error: { ErrorCode: 0 }, ...data } });
    if (operation === 'Search') {
      const [leg] = body.Segments;
      if (
        ![1, 2].includes(body.JourneyType) ||
        body.Segments.length !== body.JourneyType ||
        body.AdultCount !== 1 ||
        !body.EndUserIp ||
        body.Segments.some((segment) => segment.FlightCabinClass !== 2)
      )
        return send(422, {});
      const trace = randomUUID();
      const offer = {
        ResultIndex: randomUUID(),
        IsLCC: body.JourneyType === 2,
        IsRefundable: false,
        ResultFareType: 'RegularFare',
        Source: 135,
        ValidatingAirline: 'ZZ',
        IsHoldAllowed: true,
        IsPanRequiredAtBook: false,
        IsPanRequiredAtTicket: false,
        IsPassportRequiredAtBook: false,
        IsPassportRequiredAtTicket: false,
        IsPassportFullDetailRequiredAtBook: false,
        IsPassportFullDetailRequiredAtTicket: false,
        IsGSTMandatory: false,
        Fare: {
          Currency: body.PreferredCurrency,
          BaseFare: 100,
          Tax: 20,
          PublishedFare: 120,
          OfferedFare: 117,
        },
        Segments: body.Segments.map((segment, index) => {
          const day = segment.PreferredDepartureTime.slice(0, 10);
          const country = (code) => (code === 'DXB' ? 'AE' : 'GB');
          return [
            {
              Airline: { AirlineCode: 'ZZ', FlightNumber: String(123 + index), FareClass: 'V' },
              CabinClass: 2,
              Baggage: '20 KG',
              CabinBaggage: '7 KG',
              Origin: {
                Airport: { AirportCode: segment.Origin, CountryCode: country(segment.Origin) },
                DepTime: day + 'T08:00:00',
              },
              Destination: {
                Airport: {
                  AirportCode: segment.Destination,
                  CountryCode: country(segment.Destination),
                },
                ArrTime: day + 'T09:00:00',
              },
            },
          ];
        }),
        FareRules: [],
      };
      await pm.state.set('offer.' + trace, offer);
      return envelope({
        TraceId: trace,
        Origin: leg.Origin,
        Destination: leg.Destination,
        Results: [[offer]],
      });
    }
    if (['FareRule', 'FareQuote', 'SSR'].includes(operation)) {
      const offer = await pm.state.get('offer.' + body.TraceId);
      if (!offer || offer.ResultIndex !== body.ResultIndex) return send(409, {});
      const leg = offer.Segments[0][0];
      const data = { TraceId: body.TraceId };
      if (operation === 'FareRule')
        data.FareRules = [
          {
            Origin: leg.Origin.Airport.AirportCode,
            Destination: leg.Destination.Airport.AirportCode,
            Airline: 'ZZ',
            FareRuleDetail: 'Fixture fare is non-refundable.',
          },
        ];
      if (operation === 'FareQuote')
        Object.assign(data, {
          Results: offer,
          IsPriceChanged: false,
          FlightDetailChangeInfo: null,
        });
      if (operation === 'SSR') {
        if (offer.IsLCC) {
          data.Baggage = offer.Segments.map(([segment]) => [
            {
              Code: 'BAG5',
              Weight: 5,
              Price: 7.5,
              Currency: offer.Fare.Currency,
              WayType: 2,
              Description: 2,
              AirlineCode: segment.Airline.AirlineCode,
              FlightNumber: segment.Airline.FlightNumber,
              Origin: segment.Origin.Airport.AirportCode,
              Destination: segment.Destination.Airport.AirportCode,
            },
          ]);
        } else data.Meal = [{ Code: 'VGML', Description: 'Vegetarian meal' }];
      }
      return envelope(data);
    }
    if (operation === 'Book' || operation === 'Ticket') {
      const offer = await pm.state.get('offer.' + body.TrackingId);
      if (
        !offer ||
        body.ResultId !== offer.ResultIndex ||
        !body.Itinerary?.AgentRefNo ||
        body.Itinerary.Passenger.length !== 1 ||
        body.Itinerary.Passenger[0].Meal?.Code !== 'VGML' ||
        body.IsPriceChangeAccepted !== false
      )
        return send(422, {});
      const previous = await pm.state.get('held.' + body.TrackingId);
      if (
        (operation === 'Book' && previous) ||
        (operation === 'Ticket' && (!previous || previous.Ticketed || body.PNR !== previous.PNR))
      )
        return send(409, {});
      const pnr = previous?.PNR || randomUUID().slice(0, 6).toUpperCase();
      const bookingId = previous?.BookingId || String(parseInt(randomUUID().slice(0, 8), 16) + 1);
      const passenger = body.Itinerary.Passenger.map((p) => ({
        PaxId: 101,
        FirstName: p.FirstName,
        LastName: p.LastName,
        Meal: p.Meal,
        ...(operation === 'Ticket'
          ? { Ticket: { TicketNumber: '0011234567890', Status: 'OK' } }
          : {}),
      }));
      const itinerary = {
        AgentRefNo: body.Itinerary.AgentRefNo,
        PNR: pnr,
        BookingId: bookingId,
        Ticketed: operation === 'Ticket',
        Fare: offer.Fare,
        Segments_BE: offer.Segments.flat().map((s, i) => ({ ...s, SegmentId: 201 + i })),
        Passenger: passenger,
      };
      await pm.state.set('held.' + body.TrackingId, itinerary);
      await pm.state.set('pnr.' + pnr, body.TrackingId);
      return send(200, {
        IsSuccess: true,
        Status: 1,
        TrackingId: body.TrackingId,
        Errors: [],
        PNR: pnr,
        BookingId: bookingId,
        Itinerary: itinerary,
      });
    }
    if (operation === 'RefundApi') {
      const trace = await pm.state.get('pnr.' + body.PNR);
      const held = await pm.state.get('held.' + trace);
      if (
        !held?.Ticketed ||
        held.BookingId !== body.BookingId ||
        body.SelectedPax !== '101' ||
        body.SelectedSector !== '201' ||
        body.ProcessType !== 2 ||
        ![1, 2].includes(body.TaskType)
      )
        return send(422, {});
      if (body.TaskType === 2) {
        if (await pm.state.get('credit.' + trace)) return send(409, {});
        await pm.state.set('credit.' + trace, true);
      }
      return send(200, {
        IsSuccess: true,
        Errors: [],
        PNR: body.PNR,
        Currency: held.Fare.Currency,
        RefundApplicable: true,
        RefundAmout: 100,
        CreditNote: body.TaskType === 2 ? 'fixture-final-credit' : null,
      });
    }
    if (operation === 'GetBookingDetails') {
      const trace = body.TrackingId || (await pm.state.get('pnr.' + body.PNR));
      const itinerary = await pm.state.get('held.' + trace);
      if (!itinerary) return send(200, { IsSuccess: false, Errors: [{}] });
      return send(200, {
        IsSuccess: true,
        Status: 1,
        TrackingId: trace,
        Errors: [],
        Itinerary: itinerary,
      });
    }
    return send(501, {});
  })
  .listen(process.env.PORT || 4505);
