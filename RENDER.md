# Montra Digital — bot no ar em 10 minutos (Render grátis)

Sem cartão, sem terminal, sem chave SSH. Só precisas do navegador no computador.

## Os 5 passos

**1. Criar conta no Render**
Vai a `render.com` → Sign Up → cria a conta só com o e-mail. Não pede cartão.

**2. Pôr o código no GitHub (só pelo navegador, sem git)**
- Vai a `github.com/new` → nome do repositório: `montra-digital-bot` → Create repository.
- Clica em `uploading an existing file` → arrasta para lá todos os ficheiros
  deste zip descompactado (inclui o `render.yaml`) → Commit changes.

**3. Criar o serviço no Render**
- No Render: `New +` → `Web Service` → liga a conta do GitHub → escolhe o
  repositório `montra-digital-bot`.
- O Render deteta o `render.yaml` sozinho. Clica em `Create Web Service` e
  espera o deploy terminar (2 a 3 minutos).

**4. Preencher as variáveis**
No serviço, em `Environment` → `Add Environment Variable`, copia os nomes do
`.env.example` e cola os valores verdadeiros:
- `WHATSAPP_VERIFY_TOKEN` — inventa uma palavra-passe (vai ser preciso na Meta)
- `WHATSAPP_TOKEN` — o token da API do WhatsApp (Meta)
- `WHATSAPP_PHONE_NUMBER_ID` — o ID do número (Meta)
- O resto é opcional para já: sem `TOPGESTOR_API_BASE_URL` o bot fica no modo
  semi-automático e avisa-te de cada pedido.

**5. Ligar os webhooks**
Copia o endereço público do serviço (algo como
`https://montra-digital-bot.onrender.com`) e usa-o no lugar do endereço do
túnel, na mesma tabela do README:
- Meta: Callback URL `<URL>/webhook/whatsapp`, Verify token igual ao
  `WHATSAPP_VERIFY_TOKEN`, subscrever o campo `messages`.
- Top Gestor: webhook `<URL>/webhook/topgestor`.

## O que o plano grátis não faz (para saberes antes)

- **Dorme após 15 minutos sem mensagens.** A primeira resposta depois de
  acordar pode demorar cerca de 1 minuto. Serve para testar e para começar;
  quando quiseres 24/7 sem dormir, muda-se este mesmo código para a máquina
  Oracle do guia, sem mudar nada no bot.
- **O disco não é permanente.** O ficheiro `data/orders.json` apaga-se quando o
  serviço reinicia. Em modo semi-automático o bot avisa-te de cada pedido,
  por isso nada se perde — o registo fica contigo.

## Confirmar que está no ar

Abre `https://<o-teu-endereco>.onrender.com/health` no navegador.
Tem de aparecer `{"ok":true,"service":"montra-digital-bot"}`.
