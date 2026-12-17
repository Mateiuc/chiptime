// Decides when an automatically scanned VIN is trustworthy enough to accept.
// Every VIN requires two consecutive, identical 17-character readings.
// There are no check-digit or country-specific shortcuts.
import { validateVin } from '@/lib/vinDecoder';

export interface VinConsensus {
  /** Feed one frame's reading; returns the VIN once it can be trusted. */
  push(reading: string | null | undefined): string | null;
}

export function createVinConsensus(): VinConsensus {
  let previous: string | null = null;
  return {
    push(reading) {
      const vin = (reading || '').toUpperCase();
      if (!validateVin(vin)) {
        previous = null;
        return null;
      }
      if (vin === previous) return vin;
      previous = vin;
      return null;
    },
  };
}
