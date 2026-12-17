/** Only hotel-detail routes may be used as the checkout's customer-controlled back link. */
export function returnToHotel(value: string | undefined): string {
  if (
    !value ||
    value.length > 8000 ||
    value.includes('\\') ||
    [...value].some((character) => character.charCodeAt(0) < 32)
  )
    return '/hotels';
  try {
    const url = new URL(value, 'https://hotel.invalid');
    if (url.origin !== 'https://hotel.invalid' || !/^\/hotels\/[a-zA-Z0-9-]+$/.test(url.pathname))
      return '/hotels';
    url.searchParams.delete('nationality');
    return `${url.pathname}${url.search}`;
  } catch {
    return '/hotels';
  }
}
