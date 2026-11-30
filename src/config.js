import 'dotenv/config';

function required(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  return v;
}

export const config = {
  discord: {
    token: required('DISCORD_TOKEN'),
    clientId: required('DISCORD_CLIENT_ID'),
    guildId: required('GUILD_ID'),
    staffRoleId: required('STAFF_ROLE_ID'),
    ticketCategoryId: process.env.TICKET_CATEGORY_ID || null,
    // Categoria para onde o ticket é movido ao clicar em "Entregue".
    deliveredCategoryId: process.env.DELIVERED_CATEGORY_ID || '1575694186882015323',
    // Canal onde fica o painel "Abrir ticket" (postado com /painel); citado no card de boas-vindas.
    ticketPanelChannelId: process.env.TICKET_PANEL_CHANNEL_ID || null,
    catalogChannelId: process.env.CATALOG_CHANNEL_ID || null,
    salesChannelId: process.env.SALES_CHANNEL_ID || null,
    transcriptChannelId: process.env.TRANSCRIPT_CHANNEL_ID || null,
    // Canal onde a mensagem de boas-vindas é postada quando alguém entra (deixe vazio pra desativar).
    welcomeChannelId: process.env.WELCOME_CHANNEL_ID || null,
    // Indicações: canal onde marcam quem indicou (+1 ponto) e canal do ranking.
    referralChannelId: process.env.REFERRAL_CHANNEL_ID || null,
    referralRankingChannelId: process.env.REFERRAL_RANKING_CHANNEL_ID || null,
    // Canal do painel "Agenda de entregas" (pedidos pendentes com prazo).
    agendaChannelId: process.env.AGENDA_CHANNEL_ID || '1576782481183744070',
  },
  // Imagem exibida no painel "Abrir ticket" e na mensagem de atendimento aberto
  // (se vazia, usa o banner padrão da marca).
  ticketImageUrl: process.env.TICKET_IMAGE_URL || null,
  // Mensagem de boas-vindas (GuildMemberAdd).
  welcome: {
    title: process.env.WELCOME_TITLE || null, // se vazio, usa um título padrão com o nome da marca
    imageUrl: process.env.WELCOME_IMAGE_URL || null, // banner grande exibido no card
    // A imagem pequena do canto é o avatar do usuário que entrou (vem do Discord, não do .env).
  },
  // Google Agenda (opcional): conta de serviço com acesso de edição à agenda.
  // GOOGLE_SERVICE_ACCOUNT_JSON = conteúdo do JSON da chave (puro ou base64), ou
  // GOOGLE_SERVICE_ACCOUNT_FILE = caminho do arquivo. Sem isso, a integração fica desligada.
  google: {
    calendarId: process.env.GOOGLE_CALENDAR_ID || null,
    serviceAccountJson: process.env.GOOGLE_SERVICE_ACCOUNT_JSON || null,
    serviceAccountFile: process.env.GOOGLE_SERVICE_ACCOUNT_FILE || null,
  },
  supabase: {
    url: required('SUPABASE_URL'),
    serviceKey: required('SUPABASE_SERVICE_KEY'),
  },
  pix: {
    key: required('PIX_KEY'),
    merchantName: (process.env.PIX_MERCHANT_NAME || 'LOJA').toUpperCase(),
    merchantCity: (process.env.PIX_MERCHANT_CITY || 'BRASIL').toUpperCase(),
  },
  brandColor: parseInt(process.env.BRAND_COLOR || 'D4AF37', 16),
  // Identidade visual padronizada dos embeds (faixa/banner + rodapé com a marca).
  brand: (() => {
    const name = process.env.BRAND_NAME || 'Encanto Studios';
    return {
      name,
      bannerUrl: process.env.BRAND_BANNER_URL || null, // a "faixa" exibida embaixo dos embeds
      logoUrl: process.env.BRAND_LOGO_URL || null,     // ícone do rodapé (opcional)
      footer:
        process.env.BRAND_FOOTER ||
        `© ${new Date().getFullYear()} Encanto • Todos os direitos reservados.`,
    };
  })(),
};
