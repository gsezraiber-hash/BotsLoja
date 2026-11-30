// Integração com o Google Agenda via conta de serviço (sem dependências extras).
// O bot assina um JWT com a chave da conta de serviço, troca por um access token
// e chama a API REST do Calendar. Desativado se as variáveis não estiverem definidas.
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { config } from '../config.js';

const SCOPE = 'https://www.googleapis.com/auth/calendar';
const API = 'https://www.googleapis.com/calendar/v3';

// Cores do Google Agenda: 5 = amarelo (pendente), 10 = verde (entregue).
const COLOR_PENDING = '5';
const COLOR_DELIVERED = '10';

let credentials;
function getCredentials() {
  if (credentials !== undefined) return credentials;
  const { serviceAccountJson, serviceAccountFile } = config.google;
  try {
    let raw = serviceAccountJson;
    if (!raw && serviceAccountFile) raw = readFileSync(serviceAccountFile, 'utf8');
    if (!raw) return (credentials = null);
    // Aceita o JSON puro ou em base64.
    if (!raw.trim().startsWith('{')) raw = Buffer.from(raw, 'base64').toString('utf8');
    credentials = JSON.parse(raw);
  } catch (e) {
    console.error('Google Agenda: credencial da conta de serviço inválida:', e.message);
    credentials = null;
  }
  return credentials;
}

export function gcalEnabled() {
  return !!(config.google.calendarId && getCredentials());
}

const b64url = (v) => Buffer.from(v).toString('base64url');

let cachedToken = null;
async function accessToken() {
  if (cachedToken && cachedToken.exp > Date.now() + 60_000) return cachedToken.value;
  const creds = getCredentials();
  const now = Math.floor(Date.now() / 1000);
  const unsigned =
    b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) +
    '.' +
    b64url(
      JSON.stringify({
        iss: creds.client_email,
        scope: SCOPE,
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      }),
    );
  const signature = createSign('RSA-SHA256').update(unsigned).sign(creds.private_key, 'base64url');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Google OAuth ${res.status}: ${body.error_description || body.error}`);
  cachedToken = { value: body.access_token, exp: Date.now() + body.expires_in * 1000 };
  return cachedToken.value;
}

async function api(method, path, body) {
  const res = await fetch(`${API}/calendars/${encodeURIComponent(config.google.calendarId)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(`Google Agenda ${res.status}: ${data?.error?.message || res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function nextDay(iso) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

function ticketUrl(channelId) {
  return `https://discord.com/channels/${config.discord.guildId}/${channelId}`;
}

// Evento de dia inteiro na data do prazo.
function eventBody(entry, { delivered = false, clientName } = {}) {
  const lines = [
    `Pedido: ${entry.name}`,
    clientName ? `Cliente: ${clientName}` : null,
    `Ticket: ${ticketUrl(entry.channel_id)}`,
    delivered ? '\n✅ Entregue.' : null,
  ].filter(Boolean);
  return {
    summary: `${delivered ? '✅ Entregue' : '📦 Entrega'}: ${entry.name}`,
    description: lines.join('\n'),
    start: { date: entry.due_date },
    end: { date: nextDay(entry.due_date) },
    colorId: delivered ? COLOR_DELIVERED : COLOR_PENDING,
    source: { title: 'Ticket no Discord', url: ticketUrl(entry.channel_id) },
  };
}

// Cria ou atualiza o evento do prazo. Retorna o id do evento.
export async function upsertEvent(entry, opts) {
  const body = eventBody(entry, opts);
  if (entry.google_event_id) {
    try {
      const ev = await api('PATCH', `/events/${entry.google_event_id}`, body);
      return ev.id;
    } catch (e) {
      // Evento apagado manualmente no Google: cria de novo.
      if (e.status !== 404 && e.status !== 410) throw e;
    }
  }
  const ev = await api('POST', '/events', body);
  return ev.id;
}

// Marca o evento como entregue (verde), mantendo o histórico na agenda.
export async function markEventDelivered(entry) {
  if (!entry.google_event_id) return;
  await api('PATCH', `/events/${entry.google_event_id}`, eventBody(entry, { delivered: true }));
}

// Remove o evento (ticket fechado sem entrega).
export async function deleteEvent(entry) {
  if (!entry.google_event_id) return;
  await api('DELETE', `/events/${entry.google_event_id}`).catch((e) => {
    if (e.status !== 404 && e.status !== 410) throw e;
  });
}
