// PM2 — arranque automatico do bot (ver Guia, Parte 7).
// Uso: pm2 start ecosystem.config.js --env production && pm2 save && pm2 startup
module.exports = {
  apps: [
    {
      name: 'montra-bot',
      script: 'index.js',
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '300M',
      env: { NODE_ENV: 'production' },
    },
  ],
};
