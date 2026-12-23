import { Platform } from 'react-native';
import { fetch } from 'expo/fetch';
import { File } from 'expo-file-system';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAX_UPLOAD_BYTES,
  type Attachment,
  type ChatMessage,
  type ProposedEntry,
  type Statement,
} from '../domain/assistant-types';
import type { Currency } from '../domain/ledger';
import { readAssistant, STREAM_TYPE, type AssistantProgress } from './assistant';
import { websiteUrl } from './public-config';

const website = process.env.EXPO_PUBLIC_WEBSITE_URL || websiteUrl;
// The website accepts browser requests only from its own pages. Native apps are not affected.
export const aiAvailable = Platform.OS !== 'web' || !!process.env.EXPO_PUBLIC_WEBSITE_URL;

export const canAttach = Platform.OS !== 'web';

export async function askAssistant(
  client: SupabaseClient,
  body: {
    messages: ChatMessage[];
    sheet_id: string;
    currency: Currency;
    previews: ProposedEntry[];
    statement: Statement | null;
  },
  signal: AbortSignal,
  onProgress: (event: AssistantProgress) => void,
) {
  const { data, error } = await client.auth.getSession();
  if (error || !data.session) throw Error('Sign in again before using the assistant.');
  let response;
  try {
    response = await fetch(website + '/api/assistant', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: STREAM_TYPE,
        Authorization: 'Bearer ' + data.session.access_token,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (reason) {
    if (signal.aborted) throw reason;
    throw Error('Couldn’t reach Finance Studio. Check your connection and try again.');
  }
  return readAssistant(response, onProgress);
}

const types: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  csv: 'text/csv',
  txt: 'text/plain',
};
export async function pickAttachment(existing: Attachment[]): Promise<Attachment | null> {
  if (existing.length >= 5)
    throw Error('Attach up to 5 files per chat. Start a new chat for more.');
  const picked = await File.pickFileAsync({
    mimeTypes: ['application/pdf', 'image/png', 'image/jpeg', 'text/csv', 'text/plain'],
  });
  if (picked.canceled) return null;
  const file = picked.result;
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const declared = /comma-separated-values|ms-excel/.test(file.type) ? 'text/csv' : file.type;
  const type = types[extension] ?? declared;
  const suffix = Object.keys(types).find((key) => types[key] === type);
  if (!suffix) throw Error('Choose a PDF, PNG, JPEG, CSV or text file.');
  // Android may return an internal ID instead of the file's name.
  const name = types[extension]
    ? file.name.slice(-160)
    : `Attachment ${existing.length + 1}.${suffix}`;
  const used = existing.reduce((size, item) => size + Math.ceil((item.data.length * 3) / 4), 0);
  if (used + file.size > MAX_UPLOAD_BYTES)
    throw Error('Keep attachments under 3 MB per chat. Start a new chat for more files.');
  return { name, type, data: await file.base64() };
}
