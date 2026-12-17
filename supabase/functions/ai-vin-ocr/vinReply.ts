// Never extract a VIN from an explanation or repair uncertain characters.
export function parseVinReply(text: string): string | null {
  try {
    const reply = JSON.parse(text.trim());
    if (!reply || typeof reply !== 'object' || Array.isArray(reply) ||
        Object.keys(reply).length !== 1 || typeof reply.vin !== 'string') return null;
    return /^[A-HJ-NPR-Z0-9]{17}$/.test(reply.vin) ? reply.vin : null;
  } catch {
    return null;
  }
}