// VIN reading through the app's backend AI (Claude vision). No device API key.
import { supabase } from '@/integrations/supabase/client';
import { validateVin, validateVinStrict } from '@/lib/vinDecoder';

export interface OcrResult {
  vin: string | null;
  rawText: string;
  candidates: { vin: string; valid: boolean; checksum: boolean }[];
}

interface Args {
  base64Image: string;
  mediaType?: string;
  signal?: AbortSignal;
  debug?: boolean;
}

export async function readVinWithClaude(args: Args): Promise<string | null | OcrResult> {
  const { base64Image, mediaType = 'image/png', debug } = args;

  // Give the reader an orthogonal view too: whichever way the phone is held,
  // one view has a horizontal VIN row. Both views belong to this one frame,
  // not two separate consensus readings.
  const image = new Image();
  image.src = `data:${mediaType};base64,${base64Image}`;
  await image.decode();
  const rotated = document.createElement('canvas');
  rotated.width = image.naturalHeight;
  rotated.height = image.naturalWidth;
  const context = rotated.getContext('2d');
  if (!context) throw new Error('Could not prepare the camera image.');
  context.translate(rotated.width, 0);
  context.rotate(Math.PI / 2);
  context.drawImage(image, 0, 0);
  const imageBase64Rotated = rotated.toDataURL('image/jpeg', 0.75).split(',')[1];

  const { data, error } = await supabase.functions.invoke('ai-vin-ocr', {
    body: { imageBase64: base64Image, mediaType, imageBase64Rotated },
  });

  if (error) {
    throw new Error('The VIN reader is unavailable. Please try again later.');
  }

  const vin: string | null = data?.vin || null;
  // Return one format-valid reading; the scanner requires an exact second read.
  const accepted = vin && validateVin(vin) ? vin : null;

  if (!debug) return accepted;

  return {
    vin: accepted,
    rawText: data?.rawText || '',
    candidates: vin
      ? [{ vin, valid: /^[A-HJ-NPR-Z0-9]{17}$/.test(vin), checksum: validateVinStrict(vin) }]
      : [],
  };
}
