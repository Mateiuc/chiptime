// Reads a VIN out of a photo using Claude vision via the Lovable AI Gateway.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, handlePreflight } from '../_shared/cors.ts';
import { callClaude } from '../_shared/claude.ts';

const PROMPT = [
  'Find the vehicle identification number (VIN) in this photo.',
  'It may be on a door-jamb sticker, a dashboard plate seen through the windshield, an engraved or stamped plate, a registration document or under a barcode.',
  'The photo can be taken from any position: the VIN may be sideways (rotated 90 degrees either way), upside down, tilted, small, or surrounded by other text.',
  'Mentally rotate the picture as needed and read the text in whichever direction it runs.',
  'A VIN is exactly 17 characters, using digits 0-9 and letters A-H, J-N, P, R-Z; the letters I, O and Q never appear, so read them as 1, 0 and 0.',
  'Ignore part numbers, weights, dates and other text.',
  'If one or two characters are hard to see, still give your best reading of all 17.',
  'Reply with ONLY the 17 characters in uppercase, no spaces, nothing else.',
  'If no VIN is visible in the photo, reply with exactly: NONE',
].join(' ');

// Pulls a 17-character VIN out of the model's reply, tolerating spaces or a label.
function extractVin(text: string): string | null {
  const upper = text.toUpperCase().replace(/[IOQ]/g, (c) => (c === 'I' ? '1' : '0'));
  const token = upper.match(/(?:^|[^A-Z0-9])([A-HJ-NPR-Z0-9]{17})(?![A-Z0-9])/);
  if (token) return token[1];
  const joined = upper.replace(/[^A-Z0-9]/g, '');
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(joined) ? joined : null;
}

Deno.serve(async (req) => {
  const pre = handlePreflight(req);
  if (pre) return pre;

  const cors = corsHeaders(req);
  const headers = { ...cors, 'Content-Type': 'application/json' };

  // ---- Auth check ----
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers });
  }
  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } }
  );
  const { data: userData, error: userErr } = await admin.auth.getUser(authHeader.replace('Bearer ', ''));
  if (userErr || !userData?.user) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers });
  }

  try {
    const { imageBase64, mediaType } = await req.json();
    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return new Response(JSON.stringify({ error: 'No image supplied.' }), { status: 400, headers });
    }
    // ~6MB base64 guard
    if (imageBase64.length > 8_000_000) {
      return new Response(JSON.stringify({ error: 'Image is too large.' }), { status: 400, headers });
    }

    const result = await callClaude({
      max_tokens: 300,
      messages: [{
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: mediaType || 'image/png', data: imageBase64 },
          },
          { type: 'text', text: PROMPT },
        ],
      }],
    });

    if (!result.ok) {
      return new Response(JSON.stringify({ error: result.error.message }), { status: result.error.status, headers });
    }

    const text = result.content.filter((c) => c.type === 'text').map((c) => c.text || '').join(' ');
    const vin = /\bNONE\b/i.test(text) ? null : extractVin(text);

    return new Response(JSON.stringify({ vin, rawText: text.trim() }), { status: 200, headers });
  } catch (e) {
    console.error('[ai-vin-ocr]', e);
    return new Response(JSON.stringify({ error: 'Could not read the photo.' }), { status: 500, headers });
  }
});
