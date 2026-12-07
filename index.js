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

const PORT = Number(process.env.PORT || 3000);
const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || '';
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN || '';
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
const TOPGESTOR_API_BASE_URL = (process.env.TOPGESTOR_API_BASE_URL || '').replace(/\/$/, '');
const TOPGESTOR_API_TOKEN = process.env.TOPGESTOR_API_TOKEN || '';
const TOPGESTOR_CREATE_CHARGE_PATH = process.env.TOPGESTOR_CREATE_CHARGE_PATH || '/charges';
const TOPGESTOR_WEBHOOK_SECRET = process.env.TOPGESTOR_WEBHOOK_SECRET || '';
const OWNER_WHATSAPP = process.env.OWNER_WHATSAPP || '';
const ACCESS_INSTRUCTIONS =
  process.env.ACCESS_INSTRUCTIONS ||
  'O acesso é enviado automaticamente pelo Top Gestor assim que o pagamento for confirmado, sem links — fique atento às mensagens aqui no WhatsApp.';
const HUMAN_HOURS = process.env.HUMAN_HOURS || 'todos os dias, das 9h00 às 00h00 (horário de Brasília)';

const PLANS = {
  mensal: { id: 'mensal', nome: 'Mensal', duracao: '1 mes', preco: 30.0, precoAntigo: 40.0, economia: 10 },
  trimestral: { id: 'trimestral', nome: 'Trimestral', duracao: '3 meses', preco: 80.0, precoAntigo: 120.0, economia: 40 },
  semestral: { id: 'semestral', nome: 'Semestral', duracao: '6 meses', preco: 150.0, precoAntigo: 210.0, economia: 60 },
  anual: { id: 'anual', nome: 'Anual', duracao: '12 meses', preco: 270.0, precoAntigo: 420.0, economia: 150 },
};
const fmt = (v) => `R$ ${v.toFixed(2).replace('.', ',')}`;

const sessions = new Map();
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

const MENU_TEXT =
  'Ola! Bem-vindo a Montra Digital — Tudo a um Click!\n' +
  'Filmes, series e TV ao vivo, em todos os seus dispositivos, com acesso imediato.\n' +
  'Como posso ajudar?\n' +
  '1 — Ver planos e assinar\n' +
  '2 — Ja sou cliente / Renovar\n' +
  '3 — Suporte\n' +
  '4 — Falar com um atendente' + String.fromCharCode(10) + '5 — Duvidas frequentes';

function greetingFor(date = new Date()) {   const hour = Number(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false }).format(date));   if (hour >= 5 && hour < 12) return 'Bom dia';   if (hour >= 12 && hour < 18) return 'Boa tarde';   return 'Boa noite'; }  function welcomeText(profileName) {   const name = (profileName || '').trim();   const hello = name ? `${greetingFor()}, ${name}!` : `${greetingFor()}!`;   const newline = String.fromCharCode(10);   const menuBody = MENU_TEXT.split(newline).slice(1).join(newline);   return `${hello} Seja bem-vindo(a) à Montra Digital — Tudo a um Click!` + newline + menuBody; }  const PLANS_TEXT =
  'Estes sao os nossos planos — todos com filmes e series, TV ao vivo,\n' +
  'acesso em todos os dispositivos e ativacao imediata:\n' +
  'MENSAL — R$ 30,00 (1 mes)\n' +
  'TRIMESTRAL — R$ 80,00 (3 meses) — economize R$ 40\n' +
  'SEMESTRAL — R$ 150,00 (6 meses) — economize R$ 60\n' +
  'ANUAL — R$ 270,00 (12 meses) — economize R$ 150\n' +
  'Dica: no plano Anual, cada mes sai a apenas R$ 22,50.\n' +
  'Qual plano voce quer assinar? Responda: mensal, trimestral, semestral ou anual.';

const FAQ_TEXT = `Dúvidas frequentes — Montra Digital:
1 — O que é a Montra Digital?
É um serviço de streaming com filmes, séries e TV ao vivo, em todos os seus dispositivos, com acesso imediato.
2 — Como funciona a assinatura?
Escolha um plano, confirme e receba os dados para pagamento por PIX. Após a confirmação, o acesso é ativado.
3 — Como recebo o acesso?
O acesso é enviado automaticamente pelo Top Gestor assim que o pagamento for confirmado, sem links — fique atento às mensagens aqui no WhatsApp.
4 — Posso assistir em quantos dispositivos?
Sim: TV, telemóvel e computador.
5 — Como renovo ou peço suporte?
Escreva MENU e escolha 2 para renovar ou 3 para suporte.`;

function faqAnswer(text) {
  const lower = (text || '').toLowerCase();
  if (lower === '5' || lower.includes('duvida') || lower.includes('dúvida') || lower.includes('faq') || lower.includes('perguntas frequentes') || lower.includes('duvidas frequentes')) return FAQ_TEXT;
  return null;
}

const MENU_BUTTONS = [
  { id: 'menu_planos', title: 'Ver planos' },
  { id: 'menu_renovar', title: 'Renovar' },
  { id: 'menu_suporte', title: 'Suporte' },
];
const PLAN_BUTTONS = [
  { id: 'plano_mensal', title: 'Mensal R$30' },
  { id: 'plano_trimestral', title: 'Trimestral R$80' },
  { id: 'plano_anual', title: 'Anual R$270' },
];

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

async function startSale(session, to) {
  session.step = 'choose_plan';
  await sendWhatsApp(to, PLANS_TEXT, PLAN_BUTTONS);
}

async function confirmPlan(session, to, planId) {
  const plan = PLANS[planId];
  if (!plan) return startSale(session, to);
  session.planId = planId;
  session.step = 'confirm_plan';
  await sendWhatsApp(
    to,
    `Otima escolha!\nPlano: ${plan.nome} — ${plan.duracao}\nValor: ${fmt(plan.preco)}\nInclui: filmes e series, TV ao vivo, todos os dispositivos e acesso imediato.\nPosso avancar com a cobranca? Responda SIM para continuar.`,
    [{ id: 'confirmar_sim', title: 'SIM, avancar' }],
  );
}

async function askName(session, to) {
  session.step = 'ask_name';
  await sendWhatsApp(to, 'Perfeito! Para gerar a sua cobranca, qual e o seu nome completo?');
}

async function finishOrder(session, to, kind) {
  const plan = PLANS[session.planId];
  const order = saveOrder({
    id: `MD-${Date.now()}`,
    createdAt: new Date().toISOString(),
    kind,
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
      `Perfeito! Estamos a gerar a sua cobranca.\nEm instantes voce recebe os dados para pagamento por PIX,\nno valor de ${fmt(plan.preco)}, referentes ao plano ${plan.nome}.\nAssim que o pagamento for confirmado, o seu acesso e ativado\ne voce recebe aqui as instrucoes para comecar a assistir.`,
    );
  } else {
    await sendWhatsApp(
      to,
      `Perfeito, ${session.name || ''}! O seu pedido ficou registado:\nPlano: ${plan.nome} — ${fmt(plan.preco)}.\nEm instantes voce recebe os dados para pagamento por PIX.\nAssim que o pagamento for confirmado, o seu acesso e ativado\ne voce recebe aqui as instrucoes para comecar a assistir.`,
    );
    await notifyOwner(
      `Novo pedido Montra Digital (${kind}): ${order.name} (${to}) — Plano ${plan.nome}, ${fmt(plan.preco)}. ` +
        `Criar a cobranca no Top Gestor. Pedido ${order.id}.` +
        (charge.reason ? ` Nota: ${charge.reason}` : ''),
    );
  }
}

async function handleText(session, to, rawText) {
  const text = (rawText || '').trim();
  const lower = text.toLowerCase();
  if (['menu', 'inicio', 'voltar', 'oi', 'ola', 'olá'].includes(lower) || lower.startsWith('oi ')) {
    session.step = 'menu';
    await sendWhatsApp(to, welcomeText(session.profileName), MENU_BUTTONS);
    return;
  }
  if (lower.includes('atendente') || lower === '4' || lower.includes('falar com')) {
    session.step = 'human';
    await sendWhatsApp(
      to,
      `Vou passar a sua conversa para um atendente.\nJa deixei o resumo do seu pedido pronto, para nao ter de repetir nada.\nHorario de atendimento humano: ${HUMAN_HOURS}.\nAssim que houver resposta, ela aparece aqui mesmo, nesta conversa.`,
    );
    await notifyOwner(`Cliente ${to} pediu atendimento humano. Assunto: ${session.issue || session.planId || 'geral'}.`);
    return;
  }
  if (session.step === 'menu' || session.step === 'done') {
    const faq = faqAnswer(text);
    if (faq) {
      await sendWhatsApp(to, faq, MENU_BUTTONS);
      return;
    }
  }

  switch (session.step) {
    case 'choose_plan': {
      const planId = Object.keys(PLANS).find((k) => lower.includes(k));
      if (planId) return confirmPlan(session, to, planId);
      await sendWhatsApp(to, 'Nao reconheci o plano. Responda: mensal, trimestral, semestral ou anual.');
      return;
    }
    case 'confirm_plan': {
      if (lower === 'sim' || lower.startsWith('sim')) return askName(session, to);
      session.step = 'menu';
      await sendWhatsApp(to, 'Sem problema! Quando quiser, e so escrever MENU para ver os planos novamente.', MENU_BUTTONS);
      return;
    }
    case 'ask_name': {
      session.name = text;
      return finishOrder(session, to, session.kind || 'venda');
    }
    case 'renew_ask_name': {
      session.name = text;
      const last = findOrderByPhone(to);
      if (last && PLANS[last.planId]) {
        session.planId = last.planId;
        const plan = PLANS[last.planId];
        session.step = 'confirm_plan';
        session.kind = 'renovacao';
        await sendWhatsApp(
          to,
          `Ola, ${text}! Encontrei o seu plano ${plan.nome}.\nQuer renovar o mesmo plano por ${fmt(plan.preco)}?\nOu aproveite para mudar para um plano mais longo e economizar:\nTrimestral R$ 80,00 | Semestral R$ 150,00 | Anual R$ 270,00\nResponda com o plano que prefere e geramos a cobranca na hora.`,
        );
      } else {
        session.step = 'choose_plan';
        session.kind = 'renovacao';
        await sendWhatsApp(to, 'Nao encontrei um plano anterior com este numero. Qual plano quer assinar agora?', PLAN_BUTTONS);
      }
      return;
    }
    case 'support_ask_issue': {
      session.issue = text;
      session.step = 'support_ask_device';
      await sendWhatsApp(
        to,
        'Vamos resolver isso. Primeiro, confirme para mim:\n1 — A sua internet esta a funcionar noutras aplicacoes?\n2 — Ja fechou e voltou a abrir a aplicacao?\n3 — Em que dispositivo esta a assistir (TV, telemovel, computador)?\nResponda e eu digo-lhe o proximo passo.',
      );
      return;
    }
    case 'support_ask_device': {
      session.device = text;
      session.step = 'support_ask_fixed';
      await sendWhatsApp(
        to,
        'Obrigado. Tente agora, por ordem:\n1 — Feche a aplicacao e volte a abrir.\n2 — Se continuar, reinicie o dispositivo.\n3 — Se travar, aproxime-se do router ou baixe a qualidade de imagem.\nResolveu? Responda SIM ou NAO.',
      );
      return;
    }
    case 'support_ask_fixed': {
      if (lower.startsWith('sim')) {
        session.step = 'menu';
        await sendWhatsApp(to, 'Otimo, fico feliz que tenha resolvido! Se precisar de novo, e so escrever MENU.', MENU_BUTTONS);
      } else {
        session.step = 'human';
        await sendWhatsApp(
          to,
          `Vou passar a sua conversa para um atendente.\nResumo: ${session.issue || 'problema de suporte'} — dispositivo/respostas: ${session.device || ''}.\nHorario de atendimento humano: ${HUMAN_HOURS}.`,
        );
        await notifyOwner(`Suporte Montra Digital — cliente ${to}: ${session.issue || ''} | ${session.device || ''}.`);
      }
      return;
    }
    case 'menu':
    default: {
      if (lower === '1' || lower.includes('plano') || lower.includes('assinar') || lower.includes('preco')) {
        session.kind = 'venda';
        return startSale(session, to);
      }
      if (lower === '2' || lower.includes('renovar') || lower.includes('ja sou cliente')) {
        session.kind = 'renovacao';
        session.step = 'renew_ask_name';
        await sendWhatsApp(to, 'Claro! Para localizar a sua conta, qual e o nome com que a conta foi criada?');
        return;
      }
      if (lower === '3' || lower.includes('suporte') || lower.includes('problema') || lower.includes('nao abre') || lower.includes('trav')) {
        session.step = 'support_ask_issue';
        await sendWhatsApp(
          to,
          'Vamos resolver. Qual e o problema: nao abre / nao carrega, esta a travar, problema de acesso (login), ou nao funciona num dispositivo especifico? Descreva em poucas palavras.',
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
  if (buttonId === 'menu_renovar') {
    session.kind = 'renovacao';
    session.step = 'renew_ask_name';
    return sendWhatsApp(to, 'Claro! Para localizar a sua conta, qual e o nome com que a conta foi criada?');
  }
  if (buttonId === 'menu_suporte') {
    session.step = 'support_ask_issue';
    return sendWhatsApp(
      to,
      'Vamos resolver. Qual e o problema: nao abre / nao carrega, esta a travar, problema de acesso (login), ou nao funciona num dispositivo especifico? Descreva em poucas palavras.',
    );
  }
  if (buttonId === 'confirmar_sim') return askName(session, to);
  return handleText(session, to, buttonId);
}

app.get('/', (req, res) => res.send('Montra Digital — chatbot online.'));
app.get('/health', (req, res) => res.json({ ok: true, service: 'montra-digital-bot' }));

app.get('/webhook/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === VERIFY_TOKEN) return res.status(200).send(challenge);
  return res.sendStatus(403);
});

app.post('/webhook/whatsapp', async (req, res) => {
  res.sendStatus(200);
  try {
    const entry = req.body?.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;
    const message = value?.messages?.[0];
    if (!message) return;
    const from = message.from;
    const session = sessions.get(from) || { step: 'menu' };
    sessions.set(from, session);
    const profileName = value?.contacts?.[0]?.profile?.name || '';
    if (profileName) session.profileName = profileName;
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
        `Pagamento confirmado. Bem-vindo a Montra Digital!\nO seu plano ${planName || (order ? order.plan : '')} esta ativo${dueDate ? ` ate ${dueDate}` : ''}.\n${ACCESS_INSTRUCTIONS}\nGuarde esta conversa: e por aqui que voce renova e pede suporte.\nBom filme!`,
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
