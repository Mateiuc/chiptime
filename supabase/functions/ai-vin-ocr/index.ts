// Reads a VIN out of a photo using Claude vision via the Lovable AI Gateway.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, handlePreflight } from '../_shared/cors.ts';
import { streamMessage, GatewayError } from 'npm:@lovable.dev/ai-gateway@0.3.6';
import type {} from '../_shared/ai-gateway/models.d.ts';
import { z } from 'npm:zod@3.25.76';
import { parseVinReply } from './vinReply.ts';

const PROMPT = [
  'Find the vehicle identification number (VIN) in this photo.',
  'It may be on a door-jamb sticker, a dashboard plate seen through the windshield, an engraved or stamped plate, a registration document or under a barcode.',
  'The photo can be taken from any position: the VIN may be sideways (rotated 90 degrees either way), upside down, tilted, small, or surrounded by other text.',
  'When two images are supplied, they show the SAME camera frame rotated differently. Read the view with the clearest horizontal row; do not treat them as different VINs.',
  'First orient the VIN text horizontally from left to right, even when the source photo is sideways. Read the printed row character by character, not from memory of common VIN patterns. Distinguish V from W carefully; a V has one bottom point and W has two. Preserve the exact printed sequence.',
  'A VIN is exactly 17 characters, using digits 0-9 and letters A-H, J-N, P, R-Z; the letters I, O and Q never appear, so read them as 1, 0 and 0.',
  'Ignore part numbers, weights, dates and other text.',
  'Read only characters actually visible. Never guess or invent unclear characters; reply NONE if any character cannot be read.',
  'Return JSON with exactly one field: vin. Set vin to the exact 17 uppercase characters, or null if unclear or absent.',
].join(' ');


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
    const parsed = z.object({
      imageBase64: z.string().min(1).max(8_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
      imageBase64Rotated: z.string().min(1).max(8_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional(),
      mediaType: z.enum(['image/jpeg', 'image/png', 'image/gif', 'image/webp']).default('image/png'),
    }).safeParse(await req.json());
    if (!parsed.success) {
      return new Response(JSON.stringify({ error: 'Supply a supported image smaller than 6MB.' }), { status: 400, headers });
    }
    const { imageBase64, mediaType, imageBase64Rotated } = parsed.data;
    const result = await streamMessage({
      model: 'anthropic/claude-haiku-5-5',
      max_tokens: 25,
      thinking: { type: 'disabled' },
      system: PROMPT,
      output_config: { format: { type: 'json_schema', schema: { type: 'object', properties: { vin: { type: ['string', 'null'] } }, required: ['vin'], additionalProperties: false } } },
      messages: [{
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: mediaType, data: imageBase64 },
          },
          ...(imageBase64Rotated ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: imageBase64Rotated } }] : []),
          { type: 'text', text: 'Read the VIN exactly from the clearest horizontal row. Return the required JSON.' },
        ],
      }],
    });
    let text = '';
    let truncated = false;
    for await (const event of result) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        text += event.delta.text;
      }
      if (event.type === 'message_delta' && event.delta.stop_reason === 'max_tokens') truncated = true;
    }

    const vin = truncated ? null : parseVinReply(text);

    return new Response(JSON.stringify({ vin, rawText: text.trim() }), { status: 200, headers });
  } catch (e) {
    if (e instanceof GatewayError) {
      console.error('[ai-vin-ocr]', e.code, e.ids);
      return new Response(JSON.stringify({ error: 'The VIN reader is unavailable. Please try again later.' }), { status: e.httpStatus || 503, headers });
    }
    console.error('[ai-vin-ocr]', e);
    return new Response(JSON.stringify({ error: 'Could not read the photo.' }), { status: 500, headers });
  }
});
