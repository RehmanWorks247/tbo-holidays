'use client';

import { ChevronRight, Globe2, Search } from 'lucide-react';
import { useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

import { useLeadGuest } from '../queries/lead-guest';
import { guestCountries } from '../utils/guest-countries';

export function LivePriceCheck({
  onConfirm,
  current,
}: {
  onConfirm: (code: string) => void;
  current?: string;
}) {
  const { remember } = useLeadGuest();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const typed = query.trim().toLowerCase();
  const countries = guestCountries.filter(
    ({ code, name }) =>
      name.toLowerCase().includes(typed) ||
      code.toLowerCase() === typed ||
      (code === 'GB' && ['uk', 'british', 'britain'].includes(typed)),
  );
  const selected = guestCountries.find(({ code }) => code === current);
  if (!selected) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery('');
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 text-sm font-semibold text-link underline underline-offset-4"
        >
          <Globe2 size={15} aria-hidden="true" /> Rates for {selected.name}
        </button>
      </DialogTrigger>
      <DialogContent lang="en">
        <DialogHeader>
          <DialogTitle>Change rate country</DialogTitle>
          <DialogDescription>
            Some hotels price rooms by the lead guest’s passport country. Change it here if needed.
          </DialogDescription>
        </DialogHeader>
        <p className="mt-3 text-sm">Current selection · {selected.name}</p>
        <label className="mt-5 flex items-center gap-2 rounded-lg border border-input px-3 py-2.5 focus-within:ring-2 focus-within:ring-ring">
          <Search size={19} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search countries"
            autoComplete="off"
            placeholder="Search countries"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="min-w-0 flex-1 bg-transparent outline-none"
          />
        </label>
        <div
          className="mt-3 max-h-[min(45dvh,22rem)] overflow-y-auto overscroll-contain"
          key={typed}
        >
          {countries.map(({ code, name }) => (
            <button
              key={code}
              type="button"
              className="flex w-full items-center gap-3 rounded-md px-3 py-3 text-start text-sm font-semibold hover:bg-muted focus-visible:bg-muted"
              onClick={() => {
                setOpen(false);
                setQuery('');
                remember(code);
                onConfirm(code);
              }}
            >
              <Globe2 size={17} className="text-muted-foreground" aria-hidden="true" />
              {name}
              <ChevronRight size={16} className="ms-auto" aria-hidden="true" />
            </button>
          ))}
          {!countries.length && (
            <p className="p-3 text-sm" role="status">
              No countries found. Try another spelling.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
