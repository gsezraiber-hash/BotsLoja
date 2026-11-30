import {
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
} from 'discord.js';
import { config } from '../config.js';
import { isStaff } from '../lib/permissions.js';
import { brandEmbed } from '../lib/embeds.js';
import { getPendingByChannel, upsertPending, finishByChannel, listPending, setEventId } from '../db/agenda.js';
import { gcalEnabled, upsertEvent, markEventDelivered, deleteEvent } from '../lib/gcal.js';

const eph = { flags: MessageFlags.Ephemeral };

export const AGENDA_IDS = {
  button: 'deadline_ticket',
  modal: 'deadline_modal',
};

const PANEL_TITLE = '📅 Agenda de entregas';

// O Brasil (horário de Brasília) não tem mais horário de verão: UTC-3 fixo.
const BRT_OFFSET_MS = -3 * 60 * 60 * 1000;

// Prazo sugerido no formulário quando o ticket ainda não tem um (em dias a partir de hoje).
const DEFAULT_DAYS = 5;

// "Hoje" em Brasília no formato YYYY-MM-DD.
function todayBRT() {
  return new Date(Date.now() + BRT_OFFSET_MS).toISOString().slice(0, 10);
}

// "2026-11-29" + 5 -> "2026-12-04"
function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

// Aceita "28/09", "28/9", "28/09/26" ou "28/09/2026" (também com - ou .).
// Sem ano: usa o ano atual, ou o próximo se a data já passou.
// Retorna "YYYY-MM-DD" ou null se for inválida.
export function parseDueDate(text) {
  const m = /^\s*(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?\s*$/.exec(text || '');
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const today = todayBRT();
  let year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : Number(today.slice(0, 4));

  const iso = (y) => `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const d = new Date(`${iso(year)}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.getUTCDate() !== day || d.getUTCMonth() + 1 !== month) return null;

  if (!m[3] && iso(year) < today) year += 1;
  return iso(year);
}

// "2026-09-28" -> "28/09/2026"
function formatDate(iso) {
  const [y, mo, d] = iso.split('-');
  return `${d}/${mo}/${y}`;
}

// Fim do dia do prazo (23:59 em Brasília) em segundos Unix, pros timestamps do Discord.
function dueUnix(iso) {
  const [y, mo, d] = iso.split('-').map(Number);
  return Math.floor(Date.UTC(y, mo - 1, d, 23, 59) / 1000) + 3 * 60 * 60;
}

function ownerIdOf(channel) {
  const m = /^ticket:(\d+)$/.exec(channel?.topic || '');
  return m ? m[1] : null;
}

// Botão "Prazo" no ticket — abre o formulário (nome do pedido + data).
export async function handleDeadlineButton(interaction) {
  if (!isStaff(interaction.member)) {
    return interaction.reply({ content: '⛔ Apenas a equipe pode definir o prazo.', ...eph });
  }

  const existing = await getPendingByChannel(interaction.channelId).catch(() => null);
  let defaultName = existing?.name;
  if (!defaultName) {
    const ownerId = ownerIdOf(interaction.channel);
    const member = ownerId ? await interaction.guild.members.fetch(ownerId).catch(() => null) : null;
    defaultName = member?.displayName || member?.user?.globalName || member?.user?.username || '';
  }

  const nameInput = new TextInputBuilder()
    .setCustomId('name')
    .setLabel('Nome do pedido')
    .setPlaceholder('Ex.: Thomas Shelby')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(80);
  if (defaultName) nameInput.setValue(defaultName.slice(0, 80));

  const dateInput = new TextInputBuilder()
    .setCustomId('date')
    .setLabel('Prazo de entrega (DD/MM)')
    .setPlaceholder('Ex.: 28/09')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(10);
  // Já tem prazo: mostra o atual. Senão, sugere o padrão (hoje + DEFAULT_DAYS).
  const suggested = existing?.due_date || addDays(todayBRT(), DEFAULT_DAYS);
  dateInput.setValue(formatDate(suggested).slice(0, 5));

  const modal = new ModalBuilder()
    .setCustomId(AGENDA_IDS.modal)
    .setTitle('📅 Prazo de entrega')
    .addComponents(
      new ActionRowBuilder().addComponents(nameInput),
      new ActionRowBuilder().addComponents(dateInput),
    );
  await interaction.showModal(modal);
}

// Envio do formulário: salva, avisa o cliente na DM e atualiza o painel.
export async function handleDeadlineModal(interaction) {
  if (!isStaff(interaction.member)) {
    return interaction.reply({ content: '⛔ Apenas a equipe pode definir o prazo.', ...eph });
  }
  const name = interaction.fields.getTextInputValue('name').trim();
  const rawDate = interaction.fields.getTextInputValue('date');
  const dueDate = parseDueDate(rawDate);
  if (!dueDate) {
    return interaction.reply({
      content: `❌ Data inválida: \`${rawDate}\`. Use o formato **DD/MM** (ex.: 28/09).`,
      ...eph,
    });
  }
  await interaction.deferReply(eph);

  const ownerId = ownerIdOf(interaction.channel);
  const { entry, updated } = await upsertPending({
    channelId: interaction.channelId,
    userId: ownerId,
    name,
    dueDate,
    createdBy: interaction.user.id,
  });

  const when = `**${formatDate(dueDate)}** (<t:${dueUnix(dueDate)}:R>)`;

  // DM pro cliente com o prazo.
  let dmOk = false;
  if (ownerId) {
    try {
      const user = await interaction.client.users.fetch(ownerId);
      const embed = brandEmbed({ banner: false })
        .setTitle(updated ? '📅 Prazo do seu pedido foi atualizado' : '📅 Prazo de entrega do seu pedido')
        .setDescription(
          [
            `Olá! O seu pedido **${name}** em **${interaction.guild.name}** tem previsão de entrega para:`,
            '',
            `🗓️ ${when}`,
            '',
            `Qualquer dúvida, é só chamar no seu ticket: ${interaction.channel}`,
          ].join('\n'),
        );
      await user.send({ embeds: [embed] });
      dmOk = true;
    } catch {
      dmOk = false;
    }
  }

  await interaction.channel.send(
    `📅 Prazo de entrega ${updated ? 'atualizado' : 'definido'} por <@${interaction.user.id}>: ` +
      `**${name}** — ${when}` +
      (ownerId ? `\n<@${ownerId}>` : ''),
  );

  await refreshAgendaPanel(interaction.client).catch((e) => console.error('Falha ao atualizar agenda:', e));

  // Google Agenda: cria/atualiza o evento do prazo.
  let gcalNote = '';
  if (gcalEnabled()) {
    try {
      const owner = ownerId ? await interaction.client.users.fetch(ownerId).catch(() => null) : null;
      const eventId = await upsertEvent(entry, { clientName: owner?.username });
      if (eventId !== entry.google_event_id) await setEventId(entry.id, eventId);
      gcalNote = ' 📆 Google Agenda atualizado.';
    } catch (e) {
      console.error('Falha ao sincronizar com o Google Agenda:', e);
      gcalNote = ' ⚠️ Não consegui atualizar o Google Agenda (veja os logs).';
    }
  }

  await interaction.editReply(
    `✅ Prazo salvo e adicionado à agenda.` +
      (dmOk
        ? ' O cliente foi avisado na DM.'
        : ' ⚠️ Não consegui mandar DM (o cliente fechou as mensagens diretas) — ele foi marcado no ticket.') +
      gcalNote,
  );
}

// Tira o ticket da fila da agenda e atualiza o painel. Não lança erro.
export async function finishAgenda(client, channelId, status = 'delivered') {
  try {
    const removed = await finishByChannel(channelId, status);
    if (!removed.length) return;
    await refreshAgendaPanel(client);
    if (gcalEnabled()) {
      for (const entry of removed) {
        await (status === 'delivered' ? markEventDelivered(entry) : deleteEvent(entry)).catch((e) =>
          console.error('Falha ao atualizar evento no Google Agenda:', e),
        );
      }
    }
  } catch (e) {
    console.error('Falha ao tirar ticket da agenda:', e);
  }
}

// Ao ligar: cria no Google Agenda os prazos pendentes que ainda não têm evento
// (ex.: definidos antes da integração existir).
export async function syncGoogleCalendar() {
  if (!gcalEnabled()) return;
  let created = 0;
  for (const entry of await listPending()) {
    if (entry.google_event_id) continue;
    try {
      await setEventId(entry.id, await upsertEvent(entry));
      created++;
    } catch (e) {
      console.error(`Falha ao criar evento no Google Agenda (${entry.name}):`, e);
    }
  }
  console.log(`📆 Google Agenda sincronizado: ${created} evento(s) criado(s).`);
}

function agendaEmbed(rows) {
  const today = todayBRT();
  const tomorrow = addDays(today, 1);

  const embed = brandEmbed().setTitle(PANEL_TITLE);
  if (!rows.length) {
    return embed.setDescription('_Nenhum pedido pendente. Tudo entregue! 🎉_');
  }

  const lines = [];
  let length = 0;
  for (const [i, r] of rows.entries()) {
    const icon = r.due_date < today ? '🔴' : r.due_date <= tomorrow ? '🟡' : '🟢';
    const late = r.due_date < today ? ' **(atrasado)**' : '';
    const line =
      `${icon} **${i + 1}. ${r.name}** — \`${formatDate(r.due_date).slice(0, 5)}\` ` +
      `· <t:${dueUnix(r.due_date)}:R>${late} · <#${r.channel_id}>`;
    if (length + line.length + 1 > 3900) {
      lines.push(`_…e mais ${rows.length - i} pedido(s)._`);
      break;
    }
    lines.push(line);
    length += line.length + 1;
  }

  const lateCount = rows.filter((r) => r.due_date < today).length;
  return embed
    .setDescription(lines.join('\n'))
    .addFields(
      { name: 'Pendentes', value: String(rows.length), inline: true },
      { name: 'Atrasados', value: String(lateCount), inline: true },
    )
    .setTimestamp();
}

// Atualiza (ou cria) a mensagem fixa da agenda no canal de agenda.
// A mensagem existente é reencontrada pelo título do embed.
export async function refreshAgendaPanel(client) {
  const channelId = config.discord.agendaChannelId;
  if (!channelId) return;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased()) return;

  const embed = agendaEmbed(await listPending());

  const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  const existing = recent?.find(
    (m) => m.author.id === client.user.id && m.embeds[0]?.title === PANEL_TITLE,
  );
  if (existing) await existing.edit({ embeds: [embed] });
  else await channel.send({ embeds: [embed] });
}
