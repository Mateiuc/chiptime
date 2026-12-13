// Decides when an automatically scanned VIN is trustworthy enough to accept.
// A VIN whose check digit is correct is accepted at once. Many cars built for
// markets outside North America have no check digit, so those are accepted
// only when two camera frames in a row give the same reading.
import { validateVin, validateVinStrict } from '@/lib/vinDecoder';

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
      if (validateVinStrict(vin) || vin === previous) return vin;
      previous = vin;
      return null;
    },
  };
}
