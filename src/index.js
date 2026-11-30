import { Client, GatewayIntentBits, Events } from 'discord.js';
import { config } from './config.js';
import { routeInteraction } from './interactions/router.js';
import { welcomeEmbed } from './lib/embeds.js';
import { handleReferralMessage, refreshRanking } from './interactions/referrals.js';
import { migrateOpenTickets } from './interactions/tickets.js';
import { refreshAgendaPanel, syncGoogleCalendar } from './interactions/agenda.js';

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    // Necessários para capturar o comprovante/arquivo enviado após clicar nos botões
    // (message collector). MessageContent é privilegiado: ative-o no Developer Portal.
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    // Necessário para o evento de boas-vindas (GuildMemberAdd). É um intent
    // PRIVILEGIADO: ative "Server Members Intent" no Developer Portal.
    GatewayIntentBits.GuildMembers,
  ],
});

client.once(Events.ClientReady, (c) => {
  console.log(`✅ Bot online como ${c.user.tag}`);
  refreshRanking(c).catch((e) => console.error('Falha ao montar ranking de indicações:', e));
  migrateOpenTickets(c).catch((e) => console.error('Falha ao atualizar tickets antigos:', e));
  const agenda = () => refreshAgendaPanel(c).catch((e) => console.error('Falha ao atualizar agenda:', e));
  agenda();
  syncGoogleCalendar().catch((e) => console.error('Falha ao sincronizar Google Agenda:', e));
  // De hora em hora, pra marcar como atrasado o que passou do prazo.
  setInterval(agenda, 60 * 60 * 1000);
});

// Indicações: marcar quem indicou no canal de indicação dá +1 ponto pra essa pessoa.
client.on(Events.MessageCreate, (message) => {
  handleReferralMessage(message).catch((e) => console.error('Falha na indicação:', e));
});

client.on(Events.InteractionCreate, routeInteraction);

// Boas-vindas: posta um card quando alguém entra no servidor.
client.on(Events.GuildMemberAdd, async (member) => {
  const channelId = config.discord.welcomeChannelId;
  if (!channelId) return; // desativado se WELCOME_CHANNEL_ID estiver vazio
  try {
    const channel = await member.client.channels.fetch(channelId).catch(() => null);
    if (!channel) return;
    await channel.send({ content: `<@${member.id}>`, embeds: [welcomeEmbed(member)] });
  } catch (e) {
    console.error('Falha ao enviar mensagem de boas-vindas:', e);
  }
});

client.login(config.discord.token);

process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e));
