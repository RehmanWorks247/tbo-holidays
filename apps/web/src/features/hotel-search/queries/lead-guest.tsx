'use client';

import { createContext, type ReactNode, useContext, useState, useSyncExternalStore } from 'react';

import { browserCountry } from '../utils/visitor-country';

const VisitorCountry = createContext<string | undefined>(undefined);
const LeadGuestContext = createContext<{ country?: string; remember: (code: string) => void }>({
  remember: () => undefined,
});

export function VisitorCountryProvider({
  children,
  country,
}: {
  children: ReactNode;
  country?: string;
}) {
  return <VisitorCountry.Provider value={country}>{children}</VisitorCountry.Provider>;
}

const subscribe = () => () => {};
const deviceCountry = () =>
  browserCountry(Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.languages);

// A correction belongs to this identity only. Never take another visitor's
// market from a shared URL or query a default country before hydration.
export function LeadGuestProvider({ children }: { children: ReactNode }) {
  const location = useContext(VisitorCountry);
  const [override, remember] = useState<string>();
  const detected = useSyncExternalStore(subscribe, deviceCountry, () => undefined);
  const country = override ?? location ?? detected;
  return (
    <LeadGuestContext.Provider value={{ country, remember }}>{children}</LeadGuestContext.Provider>
  );
}

export function useLeadGuest() {
  return useContext(LeadGuestContext);
}
