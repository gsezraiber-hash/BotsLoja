import { supabase } from '../lib/supabase.js';

// Prazo pendente do ticket, ou null.
export async function getPendingByChannel(channelId) {
  const { data, error } = await supabase
    .from('agenda')
    .select('*')
    .eq('channel_id', channelId)
    .eq('status', 'pending')
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Cria ou atualiza o prazo pendente do ticket.
export async function upsertPending({ channelId, userId, name, dueDate, createdBy }) {
  const existing = await getPendingByChannel(channelId);
  const patch = { user_id: userId, name, due_date: dueDate, created_by: createdBy };
  const query = existing
    ? supabase.from('agenda').update(patch).eq('id', existing.id)
    : supabase.from('agenda').insert({ channel_id: channelId, ...patch });
  const { data, error } = await query.select().single();
  if (error) throw error;
  return { entry: data, updated: !!existing };
}

export async function setEventId(id, googleEventId) {
  const { error } = await supabase.from('agenda').update({ google_event_id: googleEventId }).eq('id', id);
  if (error) throw error;
}

// Tira o ticket da fila ("delivered" ou "cancelled"). Retorna as linhas que saíram.
export async function finishByChannel(channelId, status) {
  const { data, error } = await supabase
    .from('agenda')
    .update({ status, finished_at: new Date().toISOString() })
    .eq('channel_id', channelId)
    .eq('status', 'pending')
    .select('*');
  if (error) throw error;
  return data;
}

export async function listPending() {
  const { data, error } = await supabase
    .from('agenda')
    .select('*')
    .eq('status', 'pending')
    .order('due_date', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data;
}
