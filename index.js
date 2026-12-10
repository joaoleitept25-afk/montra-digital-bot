// Montra Digital — Tudo a um Click!
// Chatbot de WhatsApp 24/7 (Meta WhatsApp Cloud API + Top Gestor).
// Node.js 20, Express. Sem base de dados: os pedidos ficam em data/orders.json.
// Planos e textos: poster oficial da Montra Digital (ver README.md).
// IMPORTANTE: os endpoints do Top Gestor sao configuraveis por variaveis de
// ambiente porque a documentacao exata da API REST do painel ainda nao foi
// confirmada. Enquanto TOPGESTOR_API_BASE_URL nao estiver preenchido, o bot
// trabalha no modo semi-automatico (Cenario B do plano): recolhe o pedido,
// guarda-o em data/orders.json e avisa o dono, sem inventar chamadas a API.
'use strict';

require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json({ limit: '1mb' }));
// Imagens do bot (ex.: pagamento.png) servidas em /assets — o WhatsApp
// precisa de um link público para enviar a imagem na conversa.
app.use('/assets', express.static(path.join(__dirname, 'public')));

const PORT = Number(process.env.PORT || 3000);
const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || '';
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN || '';
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
const TOPGESTOR_API_BASE_URL = (process.env.TOPGESTOR_API_BASE_URL || '').replace(/\/$/, '');
const TOPGESTOR_API_TOKEN = process.env.TOPGESTOR_API_TOKEN || '';
const TOPGESTOR_CREATE_CHARGE_PATH = process.env.TOPGESTOR_CREATE_CHARGE_PATH || '/charges';
const TOPGESTOR_WEBHOOK_SECRET = process.env.TOPGESTOR_WEBHOOK_SECRET || '';
const OWNER_WHATSAPP = process.env.OWNER_WHATSAPP || '';
// Lista de ignorados (economia de mensagens): números que falam com o
// João nesse WhatsApp mas não são clientes (amigos, família, etc.).
// Em IGNORED_NUMBERS, no Render, separados por vírgula, ex.:
// 5584999999999,5584888888888 — a Luna não responde nada a esses
// números, por isso não gastam nenhuma das 1.000 mensagens grátis.
const IGNORED_NUMBERS = new Set(
  (process.env.IGNORED_NUMBERS || '')
    .split(',')
    .map((n) => n.replace(/\D/g, ''))
    .filter(Boolean),
);
function isIgnoredNumber(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits || IGNORED_NUMBERS.size === 0) return false;
  if (IGNORED_NUMBERS.has(digits)) return true;
  // Comparar também sem o código do país (55) no início, porque o
  // João pode mandar a lista com ou sem DDD/código do país.
  const withoutCountry = digits.startsWith('55') ? digits.slice(2) : digits;
  return [...IGNORED_NUMBERS].some((n) => n === withoutCountry || n.slice(-11) === digits.slice(-11) || digits.slice(-11) === n.slice(-11));
}
const PAYMENT_IMAGE_URL =
  process.env.PAYMENT_IMAGE_URL || 'https://montra-digital-bot.onrender.com/assets/pagamento.png';
// Vídeo do tutorial de pagamento (ficheiro a enviar pelo João).
const PAYMENT_TUTORIAL_VIDEO_URL =
  process.env.PAYMENT_TUTORIAL_VIDEO_URL || 'https://montra-digital-bot.onrender.com/assets/tutorial-pagamento.mp4';
const ACCESS_INSTRUCTIONS =
  process.env.ACCESS_INSTRUCTIONS ||
  'O acesso é enviado automaticamente pelo Top Gestor assim que o pagamento for confirmado, sem links — fique atento às mensagens aqui no WhatsApp.';
const HUMAN_HOURS = process.env.HUMAN_HOURS || 'todos os dias, das 9h00 às 00h00 (horário de Brasília)';

// ---------------------------------------------------------------- planos
const PLANS = {
  mensal: { id: 'mensal', nome: 'Mensal', duracao: '1 mes', preco: 30.0, precoAntigo: 40.0, economia: 10 },
  trimestral: { id: 'trimestral', nome: 'Trimestral', duracao: '3 meses', preco: 80.0, precoAntigo: 120.0, economia: 40 },
  semestral: { id: 'semestral', nome: 'Semestral', duracao: '6 meses', preco: 150.0, precoAntigo: 210.0, economia: 60 },
  anual: { id: 'anual', nome: 'Anual', duracao: '12 meses', preco: 270.0, precoAntigo: 420.0, economia: 150 },
};
const fmt = (v) => `R$ ${v.toFixed(2).replace('.', ',')}`;

// ---------------------------------------------------------------- estado
// Conversas em memoria (o bot recomeça no menu se a maquina reiniciar).
const sessions = new Map(); // telefone -> { step, planId, name, issue, device }
const ORDERS_FILE = path.join(__dirname, 'data', 'orders.json');

function loadOrders() {
  try {
    return JSON.parse(fs.readFileSync(ORDERS_FILE, 'utf8'));
  } catch {
    return [];
  }
}
function saveOrder(order) {
  const orders = loadOrders();
  orders.push(order);
  fs.mkdirSync(path.dirname(ORDERS_FILE), { recursive: true });
  fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders, null, 2));
  return order;
}
function findOrderByPhone(phone) {
  return loadOrders().filter((o) => o.phone === phone).slice(-1)[0] || null;
}

// ---------------------------------------------------------------- envio
async function sendWhatsAppVideo(to, videoUrl, caption) {
  if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID) {
    console.log('[MODO TESTE] Sem WHATSAPP_TOKEN — vídeo que seria enviado para', to, ':', videoUrl);
    return false;
  }
  try {
    const payload = { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'video' };
    payload.video = caption ? { link: videoUrl, caption } : { link: videoUrl };
    const res = await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) console.error('[WhatsApp] Erro ao enviar vídeo:', res.status, await res.text());
    return res.ok;
  } catch (err) {
    console.error('[WhatsApp] Falha de rede ao enviar vídeo:', err.message);
    return false;
  }
}

async function sendWhatsAppImage(to, imageUrl, caption) {
  if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID) {
    console.log('[MODO TESTE] Sem WHATSAPP_TOKEN — imagem que seria enviada para', to, ':', imageUrl);
    return false;
  }
  try {
    const payload = { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'image' };
    payload.image = caption ? { link: imageUrl, caption } : { link: imageUrl };
    const res = await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) console.error('[WhatsApp] Erro ao enviar imagem:', res.status, await res.text());
    return res.ok;
  } catch (err) {
    console.error('[WhatsApp] Falha de rede ao enviar imagem:', err.message);
    return false;
  }
}

async function sendWhatsApp(to, body, buttons) {
  if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID) {
    console.log('[MODO TESTE] Sem WHATSAPP_TOKEN — mensagem que seria enviada para', to, ':', body);
    return false;
  }
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: buttons && buttons.length ? 'interactive' : 'text',
  };
  if (buttons && buttons.length) {
    payload.interactive = {
      type: 'button',
      body: { text: body },
      action: { buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) },
    };
  } else {
    payload.text = { preview_url: false, body };
  }
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) console.error('[WhatsApp] Erro ao enviar:', res.status, await res.text());
    return res.ok;
  } catch (err) {
    console.error('[WhatsApp] Falha de rede ao enviar:', err.message);
    return false;
  }
}

// ---------------------------------------------------------------- textos
const MENU_TEXT =
  'Olá! Bem-vindo à Montra Digital — Tudo a um Click!\n' +
  'Filmes, séries e TV ao vivo, em todos os seus dispositivos, com acesso imediato.\n' +
  'Me conta o que você precisa: posso mostrar os planos, ajudar a renovar, resolver um problema ou chamar um atendente para falar com você.';

// Boas-vindas criativas: saudacao conforme a hora de Brasilia e nome da
// pessoa quando a Meta envia o nome do perfil do WhatsApp (contacts[0]).
// Sem nome, usa uma saudacao generica — nunca inventa um nome.
function greetingFor(date = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false }).format(date),
  );
  if (hour >= 5 && hour < 12) return { saudacao: 'Bom dia', emoji: '☀️', frase: 'que o seu dia comece com um bom filme!' };
  if (hour >= 12 && hour < 18) return { saudacao: 'Boa tarde', emoji: '🎬', frase: 'que tal uma maratona para a tarde?' };
  if (hour >= 18 && hour < 24) return { saudacao: 'Boa noite', emoji: '🌙', frase: 'o sofá, a pipoca e o melhor do cinema e da TV esperam por você!' };
  return { saudacao: 'Boa noite', emoji: '🌙', frase: 'ainda dá tempo de ver aquele episódio antes de dormir!' };
}

function welcomeText(profileName) {
  const g = greetingFor();
  const nome = (profileName || '').trim();
  const para = nome ? `, ${nome}` : '';
  return (
    `${g.saudacao}${para}! ${g.emoji}✨\n` +
    `Bem-vindo(a) à Montra Digital — Tudo a um Click! 🎬🍿\n` +
    `Sou a Luna 🌙, a atendente virtual da Montra, e estou aqui para te ajudar! 🤖\n` +
    `${g.frase.charAt(0).toUpperCase() + g.frase.slice(1)}\n` +
    `Filmes, séries e TV ao vivo 📺, em todos os seus dispositivos 📱💻, com acesso imediato ⚡\n` +
    `Me conta o que você precisa 👇 planos 💳, pagamento 💰, resolver um problema 🛠️ ou falar com um atendente 🙋`
  );
}

const PLANS_TEXT =
  'Estes são os nossos planos — todos com filmes e séries, TV ao vivo,\n' +
  'acesso em todos os dispositivos e ativação imediata:\n' +
  'MENSAL — R$ 30,00 (1 mês)\n' +
  'TRIMESTRAL — R$ 80,00 (3 meses) — economize R$ 40\n' +
  'SEMESTRAL — R$ 150,00 (6 meses) — economize R$ 60\n' +
  'ANUAL — R$ 270,00 (12 meses) — economize R$ 150\n' +
  'Dica: no plano Anual, cada mês sai a apenas R$ 22,50.\n' +
  'Qual plano você quer assinar? É só me dizer: mensal, trimestral, semestral ou anual.';

// Primeiro atendimento: respostas diretas as duvidas mais comuns,
// sem obrigar o cliente a passar pelo menu. O bot so passa para um
// atendente humano quando o cliente pede ou quando nao sabe responder.
const FAQ_TEXT =
  'Dúvidas frequentes da Montra Digital:\n' +
  '— O que é a Montra Digital? Filmes, séries e TV ao vivo, em todos os dispositivos, com acesso imediato.\n' +
  '— Quanto custa? Mensal R$ 30,00 | Trimestral R$ 80,00 | Semestral R$ 150,00 | Anual R$ 270,00.\n' +
  '— Em que aparelhos funciona? TV, celular, tablet e computador.\n' +
  '— Como pago? Por PIX, após escolher o plano.\n' +
  '— Como pago passo a passo? É só me dizer TUTORIAL.\n' +
  '— Quando recebo o acesso? ' +
  'O acesso é enviado automaticamente pelo Top Gestor assim que o pagamento for confirmado, sem links — fique atento às mensagens aqui no WhatsApp.\n' +
  '— Como renovo? É só me dizer que quer renovar.\n' +
  '— E se travar? Me conta o problema ou pede para falar com um atendente.\n' +
  'Atendimento humano: todos os dias, das 9h00 às 00h00 (horário de Brasília).\n' +
  'Se quiser, posso mostrar os nossos planos.';

// Informações sobre pagamentos e renovação (texto do João, em pt-BR).
function paymentInfoText(profileName) {
  const nome = (profileName || '').trim();
  const saudacao = nome ? `Olá, ${nome.split(' ')[0]}! 😊` : 'Olá! 😊';
  return (
    `💳 *INFORMAÇÕES SOBRE PAGAMENTOS*\n\n` +
    `${saudacao}\n\n` +
    `Para facilitar a renovação da sua assinatura, você receberá o link de pagamento:\n\n` +
    `📅 5 dias antes do vencimento;\n` +
    `📅 3 dias antes do vencimento;\n` +
    `📅 No próprio dia do vencimento.\n\n` +
    `🔄 Durante o pagamento, você também pode alterar o seu plano, caso tenha interesse.\n\n` +
    `✅ Após a confirmação do pagamento, a sua assinatura será renovada automaticamente, sem precisar fazer mais nada!\n\n` +
    `💙 Obrigado pela confiança!\n\n` +
    `*MONTRA DIGITAL — TUDO A UM CLICK!*`
  );
}

// Tutorial de pagamento passo a passo (pt-BR) — montado com o que já
// está confirmado: escolha do plano, cobrança gerada, dados de PIX no
// WhatsApp, acesso automático pelo Top Gestor após a confirmação.
const PAYMENT_TUTORIAL_TEXT =
  `📱 *COMO PAGAR — PASSO A PASSO*\n\n` +
  `1️⃣ Escolha o seu plano: mensal, trimestral, semestral ou anual.\n` +
  `2️⃣ Me diga o seu nome completo, para eu gerar a sua cobrança.\n` +
  `3️⃣ Você vai receber aqui no WhatsApp os dados para pagar com PIX.\n` +
  `4️⃣ Abra o aplicativo do seu banco e pague com PIX — pode ser pelo QR Code ou pelo código copia e cola.\n` +
  `💡 Os dados do PIX (QR Code ou código copia e cola) chegam aqui no WhatsApp junto com a cobrança — não precisa pedir a chave, ela vem junto.\n` +
  `5️⃣ Pronto! Assim que o pagamento for confirmado, o seu acesso é ativado automaticamente pelo Top Gestor, sem precisar fazer mais nada. ✅\n\n` +
  `💡 Se for renovação, o link de pagamento chega 5 dias antes do vencimento, 3 dias antes e no dia do vencimento — e você também pode trocar de plano na hora de pagar.\n\n` +
  `❓ Alguma dúvida? É só pedir para falar com um atendente — todos os dias, das 9h00 às 00h00 (horário de Brasília).\n\n` +
  `📹✨ Assista ao vídeo e veja o passo a passo de como fazer o pagamento certinho 👉`;

// Reiniciar o roteador (texto do João, em pt-BR) — resolve a maioria
// das falhas de travamento / não carrega.
const ROUTER_RESTART_TEXT =
  `99% das falhas se resolvem assim 👇\n\n` +
  `*REINICIANDO O ROTEADOR*\n\n` +
  `1️⃣ Desligue seu roteador, TV Box ou Smart TV da tomada e espere por 3 minutos.\n` +
  `2️⃣ Ligue novamente os aparelhos e espere por mais 2 minutos até a conexão se restabelecer.\n` +
  `3️⃣ Pronto! Já pode acessar normalmente ✅\n\n` +
  `👍 Agora é só acessar e aproveitar!`;

function faqAnswer(lower, profileName) {
  if (lower.includes('preco') || lower.includes('preço') || lower.includes('qual o preco') || lower.includes('qual o preço') || lower.includes('valor') || lower.includes('quanto custa') || lower.includes('quanto é') || lower.includes('quanto e'))
    // Responder logo com a lista completa de planos (1 mensagem) em
    // vez de um resumo que obriga o cliente a pedir os planos depois
    // (2 mensagens). Quem chama isto usa os botões de plano.
    return PLANS_TEXT;
  if (lower.includes('como funciona') || lower.includes('o que e') || lower.includes('o que é') || lower.includes('o que inclui') || lower.includes('o que tem'))
    return 'A Montra Digital é streaming com filmes, séries e TV ao vivo, em todos os dispositivos, com acesso imediato após a confirmação do pagamento. Se quiser, posso mostrar os nossos planos.';
  if (lower.includes('dispositivo') || lower.includes('aparelho') || lower.includes('tv') || lower.includes('celular') || lower.includes('telemovel') || lower.includes('computador') || lower.includes('tablet'))
    return 'Funciona em TV, celular, tablet e computador — em todos os seus dispositivos, com o mesmo acesso.';
  if (lower.includes('renovar') || lower.includes('renovacao') || lower.includes('renovação') || lower.includes('vence') || lower.includes('vencimento') || lower.includes('link de pagamento'))
    return paymentInfoText(profileName);
  // Clientes novos quase nunca pedem o tutorial — dizem que não sabem
  // pagar pelo link ou pedem a chave PIX. Por isso o tutorial também
  // responde a essas falas, sem esperar que peçam por ele.
  if (lower.includes('nao sei pagar') || lower.includes('não sei pagar') || lower.includes('nao sei fazer') || lower.includes('não sei fazer') || lower.includes('nao sei como pagar') || lower.includes('não sei como pagar') || lower.includes('chave pix') || lower.includes('chave do pix') || lower.includes('me passa a chave') || lower.includes('passa a chave') || lower.includes('nao consigo pagar') || lower.includes('não consigo pagar') || lower.includes('pagar pelo link') || lower.includes('nao sei usar o link') || lower.includes('não sei usar o link'))
    return PAYMENT_TUTORIAL_TEXT;
  if (lower.includes('tutorial') || lower.includes('passo a passo') || lower.includes('como faco para pagar') || lower.includes('como faço para pagar') || lower.includes('como faco o pagamento') || lower.includes('como faço o pagamento') || lower.includes('como eu pago') || lower.includes('me ensina a pagar') || lower.includes('me ensina como pagar'))
    return PAYMENT_TUTORIAL_TEXT;
  if (lower.includes('pagamento') || lower.includes('pagar') || lower.includes('pago') || lower.includes('pix') || lower.includes('cobra') || lower.includes('boleto') || lower.includes('cartao') || lower.includes('cartão'))
    return 'O pagamento é por PIX, após escolher o plano. Assim que o pagamento for confirmado, o seu acesso é ativado automaticamente pelo Top Gestor. Se quiser o passo a passo, é só me dizer TUTORIAL.';
  if (lower.includes('acesso') || lower.includes('login') || lower.includes('senha') || lower.includes('entrar') || lower.includes('ativar') || lower.includes('liber'))
    return 'O acesso é enviado automaticamente pelo Top Gestor assim que o pagamento for confirmado, sem links — fique atento às mensagens aqui no WhatsApp.';
  if (lower.includes('roteador') || lower.includes('reiniciar') || lower.includes('travando') || lower.includes('travou') || lower.includes('falha') || lower.includes('nao carrega') || lower.includes('não carrega') || lower.includes('nao abre') || lower.includes('não abre'))
    return `${ROUTER_RESTART_TEXT}\n\nResolveu? Me diz SIM ou NÃO.`;
  if (lower.includes('cancelar') || lower.includes('cancelamento'))
    return 'Para cancelar ou pedir ajuda com o seu plano, diga ATENDENTE e um atendente fala com você no horário de atendimento humano: todos os dias, das 9h00 às 00h00 (horário de Brasília).';
  if (lower.includes('duvida') || lower.includes('dúvida') || lower.includes('pergunta') || lower.includes('informacao') || lower.includes('informação') || lower === '5')
    return FAQ_TEXT;
  return null;
}

const MENU_BUTTONS = [
  { id: 'menu_planos', title: 'Ver planos' },
  { id: 'menu_pagamento', title: 'Pagamento' },
  { id: 'menu_suporte', title: 'Suporte' },
];
const PLAN_BUTTONS = [
  { id: 'plano_mensal', title: 'Mensal R$30' },
  { id: 'plano_trimestral', title: 'Trimestral R$80' },
  { id: 'plano_anual', title: 'Anual R$270' },
];

// ---------------------------------------------------------------- Top Gestor
// Cenario A (integrado): so e usado quando TOPGESTOR_API_BASE_URL e o token
// estao preenchidos. O caminho exato do endpoint deve ser confirmado na
// documentacao da API REST do painel (API REST > Tokens de Acesso).
async function createChargeInTopGestor(order) {
  if (!TOPGESTOR_API_BASE_URL || !TOPGESTOR_API_TOKEN) return { integrated: false, reason: 'API do Top Gestor nao configurada (modo semi-automatico).' };
  try {
    const res = await fetch(`${TOPGESTOR_API_BASE_URL}${TOPGESTOR_CREATE_CHARGE_PATH}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOPGESTOR_API_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        customer_name: order.name,
        customer_phone: order.phone,
        plan: order.planId,
        amount: order.amount,
      }),
    });
    const text = await res.text();
    if (!res.ok) return { integrated: false, reason: `Top Gestor respondeu ${res.status}: ${text.slice(0, 200)}` };
    return { integrated: true, data: text };
  } catch (err) {
    return { integrated: false, reason: `Falha ao falar com o Top Gestor: ${err.message}` };
  }
}

async function notifyOwner(text) {
  if (!OWNER_WHATSAPP) {
    console.log('[PEDIDO] Aviso ao dono (OWNER_WHATSAPP nao definido):', text);
    return;
  }
  await sendWhatsApp(OWNER_WHATSAPP, text);
}

// ---------------------------------------------------------------- fluxos
async function startSale(session, to) {
  session.step = 'choose_plan';
  await sendWhatsApp(to, PLANS_TEXT, PLAN_BUTTONS);
}

async function confirmPlan(session, to, planId) {
  const plan = PLANS[planId];
  if (!plan) return startSale(session, to);
  session.planId = planId;
  // Sem o passo "Responde SIM": tocar/escolher o plano já é a
  // confirmação — pedir o nome na mesma mensagem poupa 1 resposta
  // da Luna e 1 volta do cliente por venda.
  session.step = 'ask_name';
  await sendWhatsApp(
    to,
    `Ótima escolha! 🎉\nPlano: ${plan.nome} — ${plan.duracao}\nValor: ${fmt(plan.preco)}\nInclui: filmes, séries e TV ao vivo, todos os dispositivos e acesso imediato.\n\nPara gerar a sua cobrança, qual é o seu nome completo?`,
  );
}

async function askName(session, to) {
  session.step = 'ask_name';
  await sendWhatsApp(to, 'Perfeito! Para gerar a sua cobrança, qual é o seu nome completo?');
}

async function finishOrder(session, to, kind) {
  const plan = PLANS[session.planId];
  const order = saveOrder({
    id: `MD-${Date.now()}`,
    createdAt: new Date().toISOString(),
    kind, // 'venda' | 'renovacao'
    phone: to,
    name: session.name || '',
    planId: plan.id,
    plan: plan.nome,
    amount: plan.preco,
    status: 'aguardando_pagamento',
  });
  session.step = 'done';

  const charge = await createChargeInTopGestor(order);
  if (charge.integrated) {
    await sendWhatsApp(
      to,
      `Perfeito! Estamos gerando a sua cobrança.\nEm instantes você recebe os dados para pagamento por PIX,\nno valor de ${fmt(plan.preco)}, referentes ao plano ${plan.nome}.\nAssim que o pagamento for confirmado, o seu acesso é ativado\ne você recebe aqui as instruções para começar a assistir.`,
    );
  } else {
    // Cenario B — semi-automatico: o dono cria a cobranca no Top Gestor.
    await sendWhatsApp(
      to,
      `Perfeito, ${session.name || ''}! O seu pedido ficou registrado:\nPlano: ${plan.nome} — ${fmt(plan.preco)}.\nEm instantes você recebe os dados para pagamento por PIX.\nAssim que o pagamento for confirmado, o seu acesso é ativado\ne você recebe aqui as instruções para começar a assistir.`,
    );
    await notifyOwner(
      `Novo pedido Montra Digital (${kind}): ${order.name} (${to}) — Plano ${plan.nome}, ${fmt(plan.preco)}. ` +
        `Criar a cobranca no Top Gestor. Pedido ${order.id}.` +
        (charge.reason ? ` Nota: ${charge.reason}` : ''),
    );
  }
  // Venda nova: o cliente quase nunca pede o tutorial, mas é ele quem
  // mais precisa — manda o passo a passo logo depois do pedido, antes
  // de ele travar no pagamento. O texto vai como legenda do vídeo
  // (970 caracteres, dentro do limite de 1024): 1 mensagem em vez de 2.
  if (kind === 'venda') {
    await sendWhatsAppVideo(to, PAYMENT_TUTORIAL_VIDEO_URL, PAYMENT_TUTORIAL_TEXT);
  }
}

async function handleText(session, to, rawText) {
  const text = (rawText || '').trim();
  const lower = text.toLowerCase();

  // Comandos globais, em qualquer passo.
  if (['menu', 'inicio', 'voltar', 'oi', 'ola', 'olá'].includes(lower) || lower.startsWith('oi ')) {
    session.step = 'menu';
    await sendWhatsApp(to, welcomeText(session.profileName), MENU_BUTTONS);
    return;
  }
  if (lower.includes('atendente') || lower === '4' || lower.includes('falar com')) {
    session.step = 'human';
    await sendWhatsApp(
      to,
      `Vou passar a sua conversa para um atendente.\nJá deixei o resumo do seu pedido pronto, para não ter de repetir nada.\nHorário de atendimento humano: ${HUMAN_HOURS}.\nAssim que houver resposta, ela aparece aqui mesmo, nesta conversa.`,
    );
    await notifyOwner(`Cliente ${to} pediu atendimento humano. Assunto: ${session.issue || session.planId || 'geral'}.`);
    return;
  }
  // Dificuldade para pagar / chave PIX: vale em qualquer passo da
  // conversa, porque o cliente novo trava no pagamento no meio da venda.
  if (
    lower.includes('nao sei pagar') || lower.includes('não sei pagar') ||
    lower.includes('nao sei fazer') || lower.includes('não sei fazer') ||
    lower.includes('nao sei como pagar') || lower.includes('não sei como pagar') ||
    lower.includes('chave pix') || lower.includes('chave do pix') ||
    lower.includes('me passa a chave') || lower.includes('passa a chave') ||
    lower.includes('nao consigo pagar') || lower.includes('não consigo pagar') ||
    lower.includes('pagar pelo link') || lower.includes('nao sei usar o link') ||
    lower.includes('não sei usar o link')
  ) {
    session.step = 'menu';
    await sendWhatsAppVideo(to, PAYMENT_TUTORIAL_VIDEO_URL, PAYMENT_TUTORIAL_TEXT);
    return;
  }
  // Primeiro atendimento: responder duvidas diretas antes de qualquer fluxo,
  // mas sem interromper um fluxo ja em curso (venda, renovacao, suporte).
  if (session.step === 'menu' || session.step === 'done' || !session.step) {
    const faq = faqAnswer(lower, session.profileName);
    if (faq) {
      // Resposta de suporte (reiniciar o roteador): o SIM/NÃO seguinte
      // é tratado pelo passo de suporte, não volta ao menu.
      session.step = faq.startsWith('99% das falhas') ? 'support_ask_fixed' : 'menu';
      // Economia de mensagens: imagem e vídeo vão com o texto como
      // legenda (1 mensagem em vez de 2). A imagem de pagamento tem
      // 485 caracteres de legenda e o tutorial 970 — ambos dentro do
      // limite de 1024 da legenda do WhatsApp. A contrapartida é que
      // estas duas mensagens não levam botões; o cliente continua a
      // poder escrever (ex.: "planos", "suporte").
      if (lower.includes('renovar') || lower.includes('renovacao') || lower.includes('renovação') || lower.includes('vence') || lower.includes('vencimento') || lower.includes('link de pagamento')) {
        await sendWhatsAppImage(to, PAYMENT_IMAGE_URL, faq);
        return;
      }
      if (faq === PAYMENT_TUTORIAL_TEXT) {
        await sendWhatsAppVideo(to, PAYMENT_TUTORIAL_VIDEO_URL, PAYMENT_TUTORIAL_TEXT);
        return;
      }
      // Preço: mostrar logo os planos com os botões de plano.
      await sendWhatsApp(to, faq, faq === PLANS_TEXT ? PLAN_BUTTONS : MENU_BUTTONS);
      return;
    }
  }

  switch (session.step) {
    case 'choose_plan': {
      const planId = Object.keys(PLANS).find((k) => lower.includes(k));
      if (planId) return confirmPlan(session, to, planId);
      await sendWhatsApp(to, 'Não reconheci o plano. É só me dizer: mensal, trimestral, semestral ou anual.');
      return;
    }
    case 'confirm_plan': {
      if (lower === 'sim' || lower.startsWith('sim')) return askName(session, to);
      session.step = 'menu';
      await sendWhatsApp(to, 'Sem problema! Quando quiser, é só me chamar aqui que eu mostro os planos novamente.', MENU_BUTTONS);
      return;
    }
    case 'ask_name': {
      session.name = text;
      return finishOrder(session, to, session.kind || 'venda');
    }
    case 'support_ask_issue': {
      session.issue = text;
      // Problema de acesso (login/senha): não é caso de reiniciar o
      // roteador — o acesso vem do Top Gestor após o pagamento.
      if (lower.includes('acesso') || lower.includes('login') || lower.includes('senha') || lower.includes('entrar') || lower.includes('nao consigo acessar') || lower.includes('não consigo acessar') || lower.includes('nao entra') || lower.includes('não entra')) {
        session.step = 'support_ask_fixed';
        await sendWhatsApp(
          to,
          `Vamos resolver o seu acesso 🔐\n\n` +
          `O acesso é enviado automaticamente pelo Top Gestor assim que o pagamento for confirmado, sem links — fique atento às mensagens aqui no WhatsApp.\n\n` +
          `Confere pra mim:\n` +
          `1 — O pagamento já foi confirmado? Se ainda não, é só aguardar a confirmação.\n` +
          `2 — Você está tentando entrar com o mesmo número de WhatsApp da assinatura?\n` +
          `3 — Já olhou as mensagens aqui no WhatsApp? O acesso chega por aqui.\n\n` +
          `Resolveu? Responde SIM ou NÃO.`,
        );
        return;
      }
      // Travando / falha / não carrega: em 99% dos casos é o roteador —
      // mandar logo a solução em vez de gastar 1 pergunta de diagnóstico
      // e 1 volta do cliente antes de ajudar. Só problemas vagos passam
      // pelas perguntas de diagnóstico.
      if (lower.includes('travando') || lower.includes('travou') || lower.includes('falha') || lower.includes('nao carrega') || lower.includes('não carrega') || lower.includes('nao abre') || lower.includes('não abre') || lower.includes('roteador') || lower.includes('reiniciar')) {
        session.step = 'support_ask_fixed';
        await sendWhatsApp(to, `${ROUTER_RESTART_TEXT}\n\nResolveu? Me diz SIM ou NÃO.`);
        return;
      }
      session.step = 'support_ask_device';
      await sendWhatsApp(
        to,
        'Vamos resolver isso. Primeiro, confirma para mim:\n1 — A sua internet está funcionando em outros aplicativos?\n2 — Já fechou e abriu o aplicativo de novo?\n3 — Em qual aparelho você está assistindo (TV, celular, computador)?\nMe responde e eu te digo o próximo passo.',
      );
      return;
    }
    case 'support_ask_device': {
      session.device = text;
      session.step = 'support_ask_fixed';
      await sendWhatsApp(
        to,
        `${ROUTER_RESTART_TEXT}\n\nResolveu? Responde SIM ou NÃO.`,
      );
      return;
    }
    case 'support_ask_fixed': {
      if (lower.startsWith('sim')) {
        session.step = 'menu';
        await sendWhatsApp(to, 'Ótimo, fico feliz que tenha resolvido! Se precisar de novo, é só me chamar aqui.', MENU_BUTTONS);
      } else {
        session.step = 'human';
        await sendWhatsApp(
          to,
          `Vou passar a sua conversa para um atendente.\nResumo: ${session.issue || 'problema de suporte'} — dispositivo/respostas: ${session.device || ''}.\nHorário de atendimento humano: ${HUMAN_HOURS}.`,
        );
        await notifyOwner(`Suporte Montra Digital — cliente ${to}: ${session.issue || ''} | ${session.device || ''}.`);
      }
      return;
    }
    case 'menu':
    default: {
      // Escrever só o nome do plano ("mensal") já era a venda — antes
      // caía aqui e mandava as boas-vindas outra vez, sem avançar.
      const typedPlan = Object.keys(PLANS).find((k) => lower.includes(k));
      if (typedPlan) {
        session.kind = 'venda';
        return confirmPlan(session, to, typedPlan);
      }
      if (lower === '1' || lower.includes('plano') || lower.includes('assinar') || lower.includes('preco')) {
        session.kind = 'venda';
        return startSale(session, to);
      }
      if (lower === '2' || lower.includes('renovar') || lower.includes('ja sou cliente') || lower.includes('pagamento') || lower.includes('pagar')) {
        session.step = 'menu';
        await sendWhatsAppImage(to, PAYMENT_IMAGE_URL, paymentInfoText(session.profileName));
        return;
      }
      if (lower === '3' || lower.includes('suporte') || lower.includes('problema') || lower.includes('nao abre') || lower.includes('trav')) {
        session.step = 'support_ask_issue';
        await sendWhatsApp(
          to,
          'Vamos resolver. Qual é o problema: não abre / não carrega, está travando, problema de acesso (login), ou não funciona num aparelho específico? Me conta em poucas palavras.',
        );
        return;
      }
      session.step = 'menu';
      await sendWhatsApp(to, welcomeText(session.profileName), MENU_BUTTONS);
    }
  }
}

async function handleButton(session, to, buttonId) {
  if (buttonId.startsWith('plano_')) return confirmPlan(session, to, buttonId.replace('plano_', ''));
  if (buttonId === 'menu_planos') {
    session.kind = 'venda';
    return startSale(session, to);
  }
  if (buttonId === 'menu_pagamento') {
    return sendWhatsAppImage(to, PAYMENT_IMAGE_URL, paymentInfoText(session.profileName));
  }
  if (buttonId === 'menu_suporte') {
    session.step = 'support_ask_issue';
    return sendWhatsApp(
      to,
      'Vamos resolver. Qual é o problema: não abre / não carrega, está travando, problema de acesso (login), ou não funciona num aparelho específico? Me conta em poucas palavras.',
    );
  }
  if (buttonId === 'confirmar_sim') return askName(session, to);
  return handleText(session, to, buttonId);
}

// ---------------------------------------------------------------- rotas
app.get('/', (req, res) => res.send('Montra Digital — chatbot online.'));
app.get('/health', (req, res) => res.json({ ok: true, service: 'montra-digital-bot' }));

// Verificacao do webhook da Meta (GET).
app.get('/webhook/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === VERIFY_TOKEN) return res.status(200).send(challenge);
  return res.sendStatus(403);
});

// Mensagens da Meta (POST).
app.post('/webhook/whatsapp', async (req, res) => {
  res.sendStatus(200); // Responder rapido a Meta; processar depois.
  try {
    const entry = req.body?.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;
    const message = value?.messages?.[0];
    if (!message) return;
    const from = message.from;
    // Lista de ignorados: não responder = custo zero. Fica só para o
    // João responder quando quiser, nesse mesmo WhatsApp.
    if (isIgnoredNumber(from)) {
      console.log('[Ignorado] Mensagem de número não cliente ignorada (sem resposta):', from);
      return;
    }
    const session = sessions.get(from) || { step: 'menu' };
    // Nome do perfil do WhatsApp, quando a Meta o envia (contacts[0]).
    const profileName = value?.contacts?.[0]?.profile?.name || session.profileName || '';
    if (profileName) session.profileName = profileName;
    sessions.set(from, session);
    if (message.type === 'text') await handleText(session, from, message.text?.body || '');
    else if (message.type === 'interactive') {
      const reply = message.interactive?.button_reply || message.interactive?.list_reply;
      if (reply?.id) await handleButton(session, from, reply.id);
      else await handleText(session, from, message.interactive?.button_reply?.title || '');
    } else {
      await sendWhatsApp(from, welcomeText(session.profileName), MENU_BUTTONS);
    }
  } catch (err) {
    console.error('[webhook/whatsapp] Erro:', err);
  }
});

// Webhook do Top Gestor (POST). Eventos de pagamento confirmado.
// O formato exato do evento deve ser confirmado na documentacao da API REST
// do painel; este handler aceita os campos mais comuns sem quebrar.
app.post('/webhook/topgestor', async (req, res) => {
  res.sendStatus(200);
  try {
    if (TOPGESTOR_WEBHOOK_SECRET) {
      const sig = req.headers['x-topgestor-signature'] || req.headers['x-signature'] || '';
      if (sig && sig !== TOPGESTOR_WEBHOOK_SECRET) {
        console.warn('[webhook/topgestor] Assinatura invalida — evento ignorado.');
        return;
      }
    }
    const body = req.body || {};
    console.log('[webhook/topgestor] Evento recebido:', JSON.stringify(body).slice(0, 1000));
    const event = String(body.event || body.type || body.status || '').toLowerCase();
    const isPaid = event.includes('paid') || event.includes('pago') || event.includes('confirm') || body.paid === true;
    const phone = body.customer_phone || body.phone || body.customer?.phone || null;
    const planName = body.plan || body.plan_name || '';
    const dueDate = body.due_date || body.expires_at || body.valid_until || '';
    if (isPaid && phone) {
      const order = findOrderByPhone(phone);
      if (order) {
        order.status = 'pago';
        const orders = loadOrders();
        const idx = orders.findIndex((o) => o.id === order.id);
        if (idx >= 0) orders[idx] = order;
        fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders, null, 2));
      }
      await sendWhatsApp(
        phone,
        `Pagamento confirmado. Bem-vindo à Montra Digital!\nO seu plano ${planName || (order ? order.plan : '')} está ativo${dueDate ? ` até ${dueDate}` : ''}.\n${ACCESS_INSTRUCTIONS}\nGuarde esta conversa: é por aqui que você renova e pede suporte.\nBom filme!`,
      );
    }
  } catch (err) {
    console.error('[webhook/topgestor] Erro:', err);
  }
});

app.listen(PORT, process.env.HOST || '0.0.0.0', () => {
  console.log(`Montra Digital bot a correr em http://0.0.0.0:${PORT}`);
  if (!WHATSAPP_TOKEN) console.log('Aviso: WHATSAPP_TOKEN nao definido — o bot responde em modo teste (so regista no log).');
  if (!TOPGESTOR_API_BASE_URL) console.log('Aviso: TOPGESTOR_API_BASE_URL nao definido — modo semi-automatico (Cenario B).');
});
