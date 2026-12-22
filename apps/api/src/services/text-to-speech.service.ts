/**
 * SetupMint - Lightweight Text-to-Speech (MP3) Synthesis Service
 *
 * Converts written Pre-Trade / In-Trade / Post-Trade / EOD reflections into
 * playable MP3 audio buffers so written notes can be replayed inside Voice Vault
 * just like recorded voice reflections.
 *
 * Zero external binary dependencies; works identically on macOS and AWS Linux.
 */

export interface TextToSpeechResult {
  buffer: Buffer;
  mimeType: 'audio/mpeg';
  durationSeconds: number;
  language: string;
}

const MAX_CHUNK_CHARS = 180;

function detectLanguage(text: string): string {
  // Detect Devanagari script (Hindi) vs default English
  if (/[\u0900-\u097F]/.test(text)) {
    return 'hi';
  }
  return 'en';
}

/**
 * Splits text into natural sentence/clause chunks <= MAX_CHUNK_CHARS so TTS
 * pauses cleanly at punctuation without cutting words mid-syllable.
 */
function splitTextIntoTtsChunks(rawText: string): string[] {
  const normalized = rawText.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const sentences = normalized
    .split(/(?<=[.!?।\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const sentence of sentences) {
    if (sentence.length <= MAX_CHUNK_CHARS) {
      chunks.push(sentence);
      continue;
    }

    // Split long sentences on commas/semicolons first, then words
    const clauses = sentence.split(/(?<=[,;:])\s+/);
    let current = '';
    for (const clause of clauses) {
      if ((current ? `${current} ${clause}` : clause).length <= MAX_CHUNK_CHARS) {
        current = current ? `${current} ${clause}` : clause;
      } else {
        if (current) {
          chunks.push(current);
          current = '';
        }
        if (clause.length <= MAX_CHUNK_CHARS) {
          current = clause;
        } else {
          const words = clause.split(' ');
          for (const word of words) {
            if ((current ? `${current} ${word}` : word).length <= MAX_CHUNK_CHARS) {
              current = current ? `${current} ${word}` : word;
            } else {
              if (current) chunks.push(current);
              current = word.slice(0, MAX_CHUNK_CHARS);
            }
          }
        }
      }
    }
    if (current) chunks.push(current);
  }

  // Cap at 25 chunks (~4,500 chars / ~4 minutes of speech) to keep latency fast
  return chunks.slice(0, 25);
}

export class TextToSpeechService {
  static async synthesizeToMp3(rawText: string): Promise<TextToSpeechResult> {
    const cleanText = String(rawText || '').trim();
    if (!cleanText) {
      throw new Error('Cannot synthesize empty text.');
    }

    const lang = detectLanguage(cleanText);
    const chunks = splitTextIntoTtsChunks(cleanText);
    if (chunks.length === 0) {
      throw new Error('No speakable text provided.');
    }

    const audioBuffers: Buffer[] = [];
    for (const chunk of chunks) {
      const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(
        lang
      )}&q=${encodeURIComponent(chunk)}`;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) SetupMint/1.0',
            Accept: 'audio/mpeg,*/*',
          },
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`TTS HTTP ${res.status}`);
        }
        const arrBuf = await res.arrayBuffer();
        const buf = Buffer.from(arrBuf);
        if (buf.length > 0) {
          audioBuffers.push(buf);
        }
      } finally {
        clearTimeout(timeout);
      }
    }

    if (audioBuffers.length === 0) {
      throw new Error('TTS returned empty audio.');
    }

    const combined = Buffer.concat(audioBuffers);
    // Estimate duration: Google TTS outputs ~32kbps MP3 (~4000 bytes/sec); cross-check with word count
    const bytesEstimate = Math.max(1, Math.round(combined.length / 4000));
    const words = cleanText.split(/\s+/).filter(Boolean).length;
    const wordsEstimate = Math.max(1, Math.round(words / 2.4));
    const durationSeconds = Math.max(1, Math.round((bytesEstimate + wordsEstimate) / 2));

    return {
      buffer: combined,
      mimeType: 'audio/mpeg',
      durationSeconds,
      language: lang,
    };
  }
}
