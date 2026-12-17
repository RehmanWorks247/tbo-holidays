// Synthetic v2.1 contract fixtures. The local simulation never contacts a supplier.
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const hotels = [
  { HotelCode: '100', HotelName: 'Fixture Courtyard', HotelRating: 'FourStar' },
  { HotelCode: '102', HotelName: 'Fixture Harbour', HotelRating: 'ThreeStar' },
].map((hotel) => ({
  ...hotel,
  CityId: '101',
  CityName: 'Dubai',
  CountryCode: 'AE',
  HotelFacilities: ['Wi-Fi', 'Pool'],
}));

function historyDate(day) {
  const [year, month, date] = day.split('-');
  const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  return `${date}-${months[Number(month) - 1]}-${year}`;
}

// Only synthetic payment fixtures are accepted. No payment object enters state or a response.
function validSettlement(body, hotel) {
  const info = body.PaymentInfo;
  if (body.PaymentMode === 'Limit') return info === undefined;
  if (info?.CvvNumber !== '0'.repeat(3)) return false;
  if (body.PaymentMode === 'SavedCard') return Object.keys(info).length === 1;
  return (
    body.PaymentMode === 'NewCard' &&
    info.CardNumber === '42'.repeat(8) &&
    info.CardExpirationMonth &&
    info.CardExpirationYear &&
    info.CardHolderFirstName &&
    info.CardHolderLastName &&
    info.CardHolderAddress?.AddressLine1 &&
    info.CardHolderAddress.City &&
    info.CardHolderAddress.CountryCode &&
    info.CardHolderAddress.PostalCode &&
    info.BillingAmount === hotel.Rooms[0].TotalFare &&
    info.BillingCurrency === hotel.Currency
  );
}

http
  .createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const body = typeof req.body === 'string' && req.body ? JSON.parse(req.body) : req.body;
    const reply = (code, payload) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    const status = (code, data = {}) => reply(200, { Status: { Code: code }, ...data });
    if (req.method === 'GET' && path === '/CountryList')
      return status(200, { CountryList: [{ Code: 'AE', Name: 'United Arab Emirates' }] });
    if (req.method === 'GET' && path === '/hotelcodelist')
      return reply(200, { HotelCodes: hotels.map((hotel) => Number(hotel.HotelCode)) });
    if (req.method !== 'POST') return reply(501, { error: 'simulation_endpoint_not_implemented' });
    switch (path) {
      case '/CityList':
        return status(200, {
          CityList: body.CountryCode === 'AE' ? [{ Code: '101', Name: 'Dubai' }] : [],
        });
      case '/TBOHotelCodeList':
        if (typeof body.CityCode !== 'string' || body.IsDetailedResponse !== 'true')
          return status(400);
        return status(200, { Hotels: body.CityCode === '101' ? hotels : [] });
      case '/HotelDetails':
        return status(200, {
          HotelDetails: hotels.filter((hotel) => hotel.HotelCode === body.Hotelcodes),
        });
      case '/Search': {
        if (
          !Array.isArray(body.PaxRooms) ||
          !body.PaxRooms.length ||
          !body.GuestNationality ||
          !body.CheckIn ||
          !body.CheckOut
        )
          return status(400);
        const result = [];
        for (const { HotelCode } of hotels.filter(({ HotelCode }) =>
          String(body.HotelCodes).split(',').includes(HotelCode),
        )) {
          const room = {
            Name: body.PaxRooms.map((_, i) => (i === 0 ? 'Courtyard double' : 'Family suite')),
            BookingCode: randomUUID(),
            TotalFare: 110 * body.PaxRooms.length,
            TotalTax: 10 * body.PaxRooms.length,
            IsRefundable: false,
            CancelPolicies: [],
            MealType: 'BreakFast',
            Supplements: [
              {
                Index: 1,
                Type: 'AtProperty',
                Description: 'Fixture city tax',
                Price: 4,
                Currency: 'AED',
              },
            ],
          };
          const hotel = { HotelCode, Currency: 'GBP', Rooms: [room] };
          await pm.state.set('tbo.rate.' + room.BookingCode, {
            hotel,
            occupancy: body.PaxRooms,
            checkIn: body.CheckIn,
            checkOut: body.CheckOut,
          });
          result.push(hotel);
        }
        return result.length ? status(200, { HotelResult: result }) : status(201);
      }
      case '/PreBook': {
        const rate = await pm.state.get('tbo.rate.' + body.BookingCode);
        if (!rate) return status(315);
        if (!['Limit', 'NewCard', 'SavedCard'].includes(body.PaymentMode) || body.PaymentInfo)
          return status(400);
        const hotel = { ...rate.hotel };
        if (body.PaymentMode !== 'Limit') {
          hotel.CreditCardBillingOptions = [
            { Amount: hotel.Rooms[0].TotalFare, Currency: hotel.Currency, ConvenienceCharges: 0 },
          ];
        }
        return status(200, { HotelResult: [hotel] });
      }
      case '/Book': {
        const rate = await pm.state.get('tbo.rate.' + body.BookingCode);
        if (!rate || rate.consumed) return status(315);
        if (
          !body.BookingReferenceId ||
          !body.ClientReferenceId ||
          !validSettlement(body, rate.hotel) ||
          body.BookingType !== 'Voucher' ||
          !Array.isArray(body.CustomerDetails) ||
          body.CustomerDetails.length !== rate.occupancy.length ||
          body.TotalFare !== rate.hotel.Rooms[0].TotalFare ||
          !rate.occupancy.every((room, i) => {
            const guests = body.CustomerDetails[i].CustomerNames;
            return (
              Array.isArray(guests) &&
              guests.filter((guest) => guest.Type === 'Adult').length === room.Adults &&
              guests.filter((guest) => guest.Type === 'Child').length === room.Children
            );
          })
        )
          return status(400);
        if (await pm.state.get('tbo.lookup.' + body.BookingReferenceId)) return status(400);
        const row = {
          BookingReferenceId: body.BookingReferenceId,
          ClientReferenceId: body.ClientReferenceId,
          ConfirmationNumber: 'TBO-' + randomUUID(),
          BookingStatus: 'Confirmed',
          VoucherStatus: true,
          HotelDetails: { HotelCode: rate.hotel.HotelCode },
          CheckIn: rate.checkIn,
          CheckOut: rate.checkOut,
          NoOfRooms: rate.occupancy.length,
          Rooms: rate.hotel.Rooms.map((room) => ({
            Name: room.Name,
            Currency: rate.hotel.Currency,
            TotalFare: room.TotalFare,
          })),
          HotelConfirmationNumber: 'HCN-SYNTHETIC',
        };
        await pm.state.set('tbo.rate.' + body.BookingCode, { ...rate, consumed: true });
        await pm.state.set('tbo.lookup.' + row.BookingReferenceId, row.ConfirmationNumber);
        await pm.state.set('tbo.booking.' + row.ConfirmationNumber, row);
        await pm.state.set('tbo.mode.' + row.ConfirmationNumber, body.PaymentMode);
        const history = (await pm.state.get('tbo.history')) || [];
        history.push({
          bookedOn: new Date().toISOString().slice(0, 10),
          confirmation: row.ConfirmationNumber,
        });
        await pm.state.set('tbo.history', history);
        // The second fixture commits the booking before the response fails.
        if (rate.hotel.HotelCode === '102' && row.BookingReferenceId.startsWith('history-'))
          return reply(504, { Status: { Code: 500 } });
        if (rate.hotel.HotelCode === '102') return reply(503, { Status: { Code: 500 } });
        return status(200, {
          ClientReferenceId: row.ClientReferenceId,
          ConfirmationNumber: row.ConfirmationNumber,
        });
      }
      case '/BookingDetail': {
        const id =
          body.ConfirmationNumber || (await pm.state.get('tbo.lookup.' + body.BookingReferenceId));
        const row = await pm.state.get('tbo.booking.' + id);
        if (row && (await pm.state.get('tbo.mode.' + id)) !== body.PaymentMode) return status(400);
        // Reproduce an unavailable reference lookup while the confirmation still resolves.
        if (
          row?.HotelDetails.HotelCode === '102' &&
          body.BookingReferenceId?.startsWith('history-')
        )
          return reply(200, {
            Status: { Code: 400, Description: 'Booking does not exist for the requested input' },
          });
        return row ? status(200, { BookingDetail: row }) : status(201);
      }
      case '/BookingDetailsbasedondate': {
        const { FromDate, ToDate } = body;
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(FromDate) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(ToDate) ||
          FromDate > ToDate ||
          Date.parse(ToDate) - Date.parse(FromDate) > 60 * 86_400_000
        )
          return status(400);
        const history = (await pm.state.get('tbo.history')) || [];
        const rows = [];
        for (const { bookedOn, confirmation } of history) {
          if (bookedOn < FromDate || bookedOn > ToDate) continue;
          const booking = await pm.state.get('tbo.booking.' + confirmation);
          rows.push({
            Index: rows.length + 1,
            ClientReferenceNumber: booking.ClientReferenceId,
            ConfirmationNo: booking.ConfirmationNumber,
            TBOHotelCode: booking.HotelDetails.HotelCode,
            BookingDate: historyDate(bookedOn),
            CheckInDate: historyDate(booking.CheckIn),
            CheckOutDate: historyDate(booking.CheckOut),
            BookingStatus: booking.BookingStatus === 'Confirmed' ? 'Vouchered' : 'Cancelled',
            Currency: booking.Rooms[0].Currency,
            BookingPrice: String(booking.Rooms[0].TotalFare),
          });
        }
        return status(200, { BookingDetail: rows });
      }
      case '/Cancel': {
        const key = 'tbo.booking.' + body.ConfirmationNumber;
        const row = await pm.state.get(key);
        if (!row) return status(201);
        await pm.state.set(key, { ...row, BookingStatus: 'Cancelled' });
        return status(200, { ConfirmationNumber: row.ConfirmationNumber });
      }
      default:
        return reply(501, { error: 'simulation_endpoint_not_implemented' });
    }
  })
  .listen(process.env.PORT || 4502);
